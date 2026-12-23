import {
  AgentPresenceStatus,
  CallDirection,
  CallFlowNodeType,
  CallSessionStatus,
  RingStrategy,
  Scope,
} from "@prisma/client";
import twilio from "twilio";
import { prisma } from "@/lib/prisma";
import { normalizePhone, phoneLookupVariants } from "@/lib/inbox/phone";
import { isContactBlocked } from "@/lib/inbox/contacts";
import { getCompanyByTwilioPhone } from "@/lib/inbox/conversations";
import { lookupCustomerByPhone } from "@/lib/voice/caller-lookup";
import { getCompanyCallerId } from "@/lib/voice/company-phone";
import { getOutboundCommsState } from "@/lib/communications/outbound-guard";
import { appBaseUrl, voiceClientIdentity } from "./identity";
import { localTimeParts } from "./hours-branch";
import { renderIvrGather, renderIvrNode, type FlowContext, type IvrNodeConfig } from "./ivr";
import { getAvailableAgentIdentities, getNextRoundRobinAgent } from "./presence";
import { dialVoiceClient, withVoiceCaller, voiceClientBrandFromCompany, type VoiceClientBrand } from "./client-dial";
import {
  appendCompanyQueueEnqueue,
  markCallSessionQueued,
  shouldQueueBecauseAgentsBusy,
} from "./call-queue";

function flowNodeBranch(config: unknown): "open" | "closed" {
  const branch = (config as { branch?: string } | null)?.branch;
  return branch === "closed" ? "closed" : "open";
}

type FlowNodeRow = {
  id: string;
  type: CallFlowNodeType;
  sortOrder: number;
  config: unknown;
};

function firstAiReceptionistOnBranch<T extends FlowNodeRow>(
  nodes: T[],
  branch: "open" | "closed"
): T | null {
  return (
    nodes
      .filter(
        (n) =>
          n.type === CallFlowNodeType.AI_RECEPTIONIST &&
          flowNodeBranch(n.config) === branch
      )
      .sort((a, b) => a.sortOrder - b.sortOrder)[0] ?? null
  );
}

type TwilioParams = Record<string, string>;

type VoiceResponse = InstanceType<typeof twilio.twiml.VoiceResponse>;

export function appendClientOutboundDial(
  response: VoiceResponse,
  input: {
    callerId: string;
    normalizedTo: string;
    statusUrl: string;
    actionUrl: string;
    recordCalls: boolean;
    recordingStatusUrl: string;
  }
) {
  const dial = response.dial({
    callerId: input.callerId,
    action: input.actionUrl,
    method: "POST",
    // Keep the browser leg in a ringing state until the PSTN leg answers.
    // This makes the SDK's ringing/accept events reflect the customer's leg.
    answerOnBridge: true,
    // Do not switch between Twilio and carrier-provided early-media ringback.
    ringTone: "us",
    record: input.recordCalls ? "record-from-answer-dual" : undefined,
    recordingStatusCallback: input.recordCalls
      ? input.recordingStatusUrl
      : undefined,
    recordingStatusCallbackMethod: input.recordCalls ? "POST" : undefined,
  });

  dial.number(
    {
      statusCallback: input.statusUrl,
      statusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
    },
    input.normalizedTo
  );
}

/** After a spam-gate IVR, prefer the "press 1" (or first) destination dial node. */
function resolvePostIvrDestination<
  T extends { id: string; type: CallFlowNodeType; sortOrder: number; config: unknown },
>(entryNode: T, nodes: T[]): T | null {
  const config = (entryNode.config ?? {}) as IvrNodeConfig;
  const option =
    config.options?.find((o) => o.digit === "1" && o.nextNodeId) ??
    config.options?.find((o) => o.nextNodeId);
  if (option?.nextNodeId) {
    const byId = nodes.find((n) => n.id === option.nextNodeId);
    if (byId) return byId;
  }
  const branch = flowNodeBranch(entryNode.config);
  const later = nodes
    .filter(
      (n) =>
        n.sortOrder > entryNode.sortOrder &&
        flowNodeBranch(n.config) === branch &&
        (n.type === CallFlowNodeType.DIAL_GROUP || n.type === CallFlowNodeType.DIAL_USER)
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);
  if (later[0]) return later[0];
  return (
    nodes.find(
      (n) =>
        flowNodeBranch(n.config) === branch &&
        (n.type === CallFlowNodeType.DIAL_GROUP || n.type === CallFlowNodeType.DIAL_USER)
    ) ?? null
  );
}

async function dialAvailableAgents(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  company: {
    id: string;
    name: string;
    recordCalls: boolean;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
    brandPalette?: unknown;
  },
  from: string,
  callSid?: string
) {
  if (await shouldQueueBecauseAgentsBusy(company.id)) {
    await markCallSessionQueued(company.id, callSid);
    response.say("All agents are currently on another call. Please hold.");
    appendCompanyQueueEnqueue(response, company.id);
    return;
  }

  const identities = await getAvailableAgentIdentities(company.id);
  if (!identities.length) {
    response.say("No agents are available.");
    return;
  }

  const brand = await withVoiceCaller(voiceClientBrandFromCompany(company), from);
  const dial = response.dial(
    inboundDialAttributes(company, {
      timeout: 30,
      action: `${appBaseUrl()}/api/twilio/voice/dial-complete?companyId=${company.id}`,
      method: "POST",
      callerId: from,
    })
  );
  for (const identity of identities) {
    await dialVoiceClient(dial, identity, brand);
  }
}

/**
 * Direct lines deliberately do not depend on presence. Twilio fans one Client
 * identity out to every currently registered browser and mobile device, so a
 * person's assigned number follows them everywhere they are signed in.
 */
export async function dialAssignedUser(
  response: InstanceType<typeof twilio.twiml.VoiceResponse>,
  company: {
    id: string;
    name: string;
    recordCalls: boolean;
    brandPrimaryColor?: string | null;
    brandSecondaryColor?: string | null;
    brandPalette?: unknown;
  },
  userId: string,
  from: string
) {
  const dial = response.dial(
    inboundDialAttributes(company, {
      timeout: 30,
      action: `${appBaseUrl()}/api/twilio/voice/dial-complete?companyId=${company.id}`,
      method: "POST",
      callerId: from,
    })
  );
  await dialVoiceClient(
    dial,
    voiceClientIdentity(company.id, userId),
    await withVoiceCaller(voiceClientBrandFromCompany(company), from)
  );
}

function isWithinBusinessHours(
  businessHours: unknown,
  timezone?: string | null
): boolean {
  if (!businessHours || typeof businessHours !== "object") return true;
  const { day, minutes } = localTimeParts(timezone);
  const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const dayKey = dayNames[day];
  const slot = (businessHours as Record<string, { open?: boolean; start?: string; end?: string }>)[
    dayKey
  ];
  if (!slot?.open) return false;
  if (!slot.start || !slot.end) return true;
  const [sh, sm] = slot.start.split(":").map(Number);
  const [eh, em] = slot.end.split(":").map(Number);
  return minutes >= sh * 60 + sm && minutes <= eh * 60 + em;
}

async function resolveCustomer(companyId: string, phone: string) {
  const lookup = await lookupCustomerByPhone(companyId, phone);
  if (!lookup.customerId) return null;
  return { id: lookup.customerId, name: lookup.name ?? "", phone: lookup.phone };
}

async function createInboundSession(params: {
  companyId: string;
  callSid: string;
  from: string;
  to: string;
  customerId?: string;
  phoneNumberId?: string;
  assignedUserId?: string;
}) {
  return prisma.callSession.upsert({
    where: { callSid: params.callSid },
    create: {
      companyId: params.companyId,
      callSid: params.callSid,
      direction: CallDirection.INBOUND,
      status: CallSessionStatus.RINGING,
      fromNumber: params.from,
      toNumber: params.to,
      customerId: params.customerId,
      phoneNumberId: params.phoneNumberId,
      assignedUserId: params.assignedUserId,
    },
    update: {
      status: CallSessionStatus.RINGING,
      phoneNumberId: params.phoneNumberId,
      assignedUserId: params.assignedUserId ?? null,
    },
  });
}

function inboundDialAttributes(
  company: { recordCalls: boolean },
  attrs: Record<string, unknown>
) {
  return {
    ...attrs,
    ...(company.recordCalls
      ? {
          record: "record-from-answer-dual" as const,
          recordingStatusCallback: `${appBaseUrl()}/api/twilio/voice/recording`,
          recordingStatusCallbackMethod: "POST" as const,
        }
      : {}),
  };
}

async function dialAgentGroup(
  dial: ReturnType<twilio.twiml.VoiceResponse["dial"]>,
  companyId: string,
  groupId: string,
  strategy: RingStrategy,
  brand: VoiceClientBrand
) {
  if (strategy === RingStrategy.ROUND_ROBIN) {
    const identity = await getNextRoundRobinAgent(companyId, groupId);
    if (identity) {
      await dialVoiceClient(dial, identity, brand);
      return;
    }
  }

  if (strategy === RingStrategy.SEQUENTIAL) {
    const group = await prisma.agentGroup.findFirst({
      where: { id: groupId, companyId },
      include: { members: { orderBy: { sortOrder: "asc" } } },
    });
    for (const member of group?.members ?? []) {
      const presence = await prisma.agentPresence.findUnique({ where: { userId: member.userId } });
      if (presence?.status === AgentPresenceStatus.AVAILABLE) {
        await dialVoiceClient(dial, voiceClientIdentity(companyId, member.userId), brand);
        return;
      }
    }
    return;
  }

  const identities = await getAvailableAgentIdentities(companyId);
  const group = await prisma.agentGroup.findFirst({
    where: { id: groupId, companyId },
    include: { members: true },
  });
  const memberIds = new Set(group?.members.map((m) => m.userId) ?? []);
  const filtered = identities.filter((id) => {
    const userId = id.split("_").slice(1).join("_");
    return memberIds.has(userId);
  });

  for (const identity of filtered.length ? filtered : identities) {
    await dialVoiceClient(dial, identity, brand);
  }
}

export async function buildInboundTwiml(params: TwilioParams) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  const to = params.To;
  const from = params.From;
  const callSid = params.CallSid;

  const company = await getCompanyByTwilioPhone(to);
  if (!company) {
    response.say("This number is not configured.");
    return response.toString();
  }

  // Phone-level inbox blocks apply across both SMS and voice. Reject the call
  // before creating a session or ringing employees so known spam stays silent.
  if (from && (await isContactBlocked(company.id, from, null))) {
    response.hangup();
    return response.toString();
  }

  const customer = from ? await resolveCustomer(company.id, from) : null;
  const toVariants = phoneLookupVariants(to ?? "");

  // Match PhoneNumber with the same format variants as company lookup so a
  // slight E.164 mismatch does not drop the assigned call flow.
  const phoneRecord = await prisma.phoneNumber.findFirst({
    where: {
      companyId: company.id,
      OR: toVariants.map((e164) => ({ e164 })),
    },
    include: {
      callFlow: { include: { nodes: { orderBy: { sortOrder: "asc" } } } },
      assignedUser: {
        select: { id: true, companyId: true, status: true, systemKind: true },
      },
    },
  });

  const assignedUser =
    phoneRecord?.assignedUser &&
    phoneRecord.assignedUser.companyId === company.id &&
    phoneRecord.assignedUser.status === "ACTIVE" &&
    phoneRecord.assignedUser.systemKind === null
      ? phoneRecord.assignedUser
      : null;

  let callFlow = phoneRecord?.callFlow ?? null;
  // Rehearsals are intentionally NOT attached to PhoneNumber.callFlowId. Otherwise
  // another unassigned tracking number could inherit the pilot as its fallback.
  if (!assignedUser && !callFlow && company.aiReceptionistEnabled && phoneRecord?.numberType === "TRACKING" &&
      !phoneRecord.isPrimary && !phoneRecord.trackingSource && from && callSid) {
    const pilot = await prisma.callFlowNode.findFirst({
      where: { type:"AI_RECEPTIONIST", flow:{companyId:company.id,phoneNumbers:{none:{}}},
        AND:[{config:{path:["mode"],equals:"csr-rehearsal-v1"}},
          {config:{path:["number"],equals:phoneRecord.e164}},
          {config:{path:["tester"],equals:normalizePhone(from)}},
          {config:{path:["enabled"],equals:true}}] }
    });
    if (pilot) {
      return renderIvrNode(pilot,[pilot],{companyId:company.id,flowId:pilot.flowId,from,to:phoneRecord.e164,
        callSid,recordCalls:false,transcribeCalls:false,
        clientBrand:{...voiceClientBrandFromCompany(company),callerPhone:from}});
    }
  }

  // If the dialed number has no flow, fall back to another company number that does
  // (common when company.twilioPhone is set but PhoneNumber.callFlowId was never assigned).
  // A valid individual assignment always wins over the company fallback flow.
  if (!assignedUser && !callFlow) {
    const withFlow = await prisma.phoneNumber.findFirst({
      where: { companyId: company.id, callFlowId: { not: null } },
      include: {
        callFlow: { include: { nodes: { orderBy: { sortOrder: "asc" } } } },
      },
      orderBy: [{ isPrimary: "desc" }, { updatedAt: "desc" }],
    });
    if (withFlow?.callFlow) {
      console.warn("[voice/inbound] dialed number has no call flow; using fallback number flow", {
        dialed: to,
        fallbackNumberId: withFlow.id,
        flowId: withFlow.callFlow.id,
      });
      callFlow = withFlow.callFlow;
    }
  }

  let callSessionId: string | undefined;
  if (callSid && from) {
    const session = await createInboundSession({
      companyId: company.id,
      callSid,
      from: normalizePhone(from),
      to,
      customerId: customer?.id,
      phoneNumberId: phoneRecord?.id,
      assignedUserId: assignedUser?.id,
    });
    callSessionId = session.id;
  }

  const baseCtx = (): FlowContext => ({
    flowId: callFlow?.id ?? "",
    companyId: company.id,
    from,
    to,
    callSid,
    callSessionId,
    recordCalls: company.recordCalls,
    transcribeCalls: company.transcribeCalls,
    clientBrand: { ...voiceClientBrandFromCompany(company), callerPhone: from, callerName: customer?.name ?? undefined },
  });

  if (assignedUser) {
    console.info("[voice/inbound] routing assigned number", {
      callSid,
      companyId: company.id,
      phoneNumberId: phoneRecord?.id ?? null,
      assignedUserId: assignedUser.id,
    });
    await dialAssignedUser(response, company, assignedUser.id, from);
    return response.toString();
  }

  const withinHours = isWithinBusinessHours(company.businessHours, company.timezone);

  if (!withinHours && callFlow) {
    // Prefer closed-lane AI when enabled (same as open-hours preference).
    const aiClosedEntry = company.aiReceptionistEnabled
      ? firstAiReceptionistOnBranch(callFlow.nodes, "closed")
      : null;
    const afterNode =
      aiClosedEntry ??
      (callFlow.afterHoursNodeId
        ? callFlow.nodes.find((n) => n.id === callFlow.afterHoursNodeId)
        : null);
    if (afterNode) {
      console.info("[voice/inbound] routing after-hours", {
        callSid,
        flowId: callFlow.id,
        entryType: afterNode.type,
        entryId: afterNode.id,
        aiPreferred: Boolean(aiClosedEntry),
        withinHours: false,
      });
      return renderIvrNode(afterNode, callFlow.nodes, {
        ...baseCtx(),
        flowId: callFlow.id,
      });
    }
  }

  // When AI receptionist is enabled and present on the open path, answer with it
  // even if a dial/IVR step is still marked as entry (common mis-order in the editor).
  const aiOpenEntry =
    company.aiReceptionistEnabled && callFlow
      ? firstAiReceptionistOnBranch(callFlow.nodes, "open")
      : null;

  const entryNode =
    aiOpenEntry ??
    callFlow?.nodes.find((n) => n.id === callFlow.entryNodeId) ??
    callFlow?.nodes[0];

  if (entryNode && callFlow) {
    const ctx: FlowContext = {
      ...baseCtx(),
      flowId: callFlow.id,
    };

    console.info("[voice/inbound] routing", {
      callSid,
      flowId: callFlow.id,
      entryType: entryNode.type,
      entryId: entryNode.id,
      aiPreferred: Boolean(aiOpenEntry),
      withinHours,
      knownCustomer: Boolean(customer?.id),
    });

    // Known customers skip spam-reduction IVR and ring CSRs directly (configurable).
    // Do not skip when we already preferred the AI receptionist entry.
    const skipIvr =
      !aiOpenEntry &&
      company.skipIvrForKnownCustomers !== false &&
      Boolean(customer?.id) &&
      entryNode.type === CallFlowNodeType.IVR;

    if (skipIvr) {
      const destination = resolvePostIvrDestination(entryNode, callFlow.nodes);
      if (destination) {
        return renderIvrNode(destination, callFlow.nodes, ctx);
      }
      await dialAvailableAgents(response, company, from, callSid);
      return response.toString();
    }

    if (entryNode.type === CallFlowNodeType.IVR) {
      await renderIvrGather(response, entryNode, ctx);
      return response.toString();
    }

    return renderIvrNode(entryNode, callFlow.nodes, ctx);
  }

  console.warn("[voice/inbound] no call flow; dialing available agents", {
    callSid,
    to,
    companyId: company.id,
    phoneNumberId: phoneRecord?.id ?? null,
  });
  await dialAvailableAgents(response, company, from, callSid);
  return response.toString();
}

export async function buildClientOutboundTwiml(params: TwilioParams) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  // Client SDK must send phoneNumber — Twilio overwrites reserved param names like "To".
  const to =
    params.phoneNumber ??
    params.PhoneNumber ??
    params.To ??
    params.to;
  const companyId = params.companyId;
  const customerId = params.customerId;

  if (!to?.trim() || !companyId) {
    response.say("Missing call destination.");
    return response.toString();
  }

  const company = await prisma.company.findUnique({ where: { id: companyId } });
  const callerId = await getCompanyCallerId(companyId);
  if (!callerId || !company) {
    response.say("Company phone not configured.");
    return response.toString();
  }

  const freeze = await getOutboundCommsState(companyId);
  if (freeze.disabled) {
    response.say(
      "Outbound calling is currently disabled by your administrator. This call cannot be placed."
    );
    return response.toString();
  }

  const normalizedTo = normalizePhone(to);
  const statusUrl = `${appBaseUrl()}/api/twilio/voice/status`;
  appendClientOutboundDial(response, {
    callerId,
    normalizedTo,
    statusUrl,
    actionUrl: `${appBaseUrl()}/api/twilio/voice/dial-complete`,
    recordCalls: company.recordCalls,
    recordingStatusUrl: `${appBaseUrl()}/api/twilio/voice/recording`,
  });

  if (params.CallSid) {
    const session = await prisma.callSession.upsert({
      where: { callSid: params.CallSid },
      create: {
        companyId,
        callSid: params.CallSid,
        direction: CallDirection.OUTBOUND,
        status: CallSessionStatus.RINGING,
        fromNumber: callerId,
        toNumber: normalizedTo,
        customerId: customerId || null,
        assignedUserId: params.userId || null,
      },
      update: { status: CallSessionStatus.RINGING },
    });

    await prisma.callLog.upsert({
      where: { twilioCallSid: params.CallSid },
      create: {
        companyId,
        scope: Scope.EXTERNAL,
        direction: CallDirection.OUTBOUND,
        fromNumber: callerId,
        toNumber: normalizedTo,
        customerId: customerId || null,
        userId: params.userId || null,
        sessionId: session.id,
        twilioCallSid: params.CallSid,
        status: "initiated",
      },
      update: {
        status: "initiated",
        toNumber: normalizedTo,
        customerId: customerId || null,
        userId: params.userId || null,
        sessionId: session.id,
      },
    });
  }

  return response.toString();
}

export async function buildQueueTwiml(companyId: string) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();
  response.enqueue(
    {
      waitUrl: `${appBaseUrl()}/api/twilio/voice/queue/wait?companyId=${encodeURIComponent(companyId)}`,
    },
    `company_${companyId}`
  );
  return response.toString();
}

type QueueWaitOptions = {
  companyId: string | null;
  flowId?: string | null;
  nodeId?: string | null;
  /** Digit pressed while waiting (from Gather action). */
  digits?: string | null;
};

/** Wait music for callers in queue — optional Gather for voicemail escape key. */
export async function buildQueueWaitTwiml(options: QueueWaitOptions | string | null) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  const opts: QueueWaitOptions =
    typeof options === "string" || options === null
      ? { companyId: options }
      : options;

  const { companyId, flowId, nodeId, digits } = opts;

  let voicemailDigit: string | null = null;
  if (companyId && flowId && nodeId) {
    const node = await prisma.callFlowNode.findFirst({
      where: { id: nodeId, flowId, flow: { companyId } },
      select: { config: true },
    });
    const config = (node?.config ?? {}) as { voicemailDigit?: string };
    voicemailDigit = config.voicemailDigit?.trim() || null;
  }

  if (digits && voicemailDigit && digits === voicemailDigit) {
    response.leave();
    return response.toString();
  }

  const waitQuery = new URLSearchParams();
  if (companyId) waitQuery.set("companyId", companyId);
  if (flowId) waitQuery.set("flowId", flowId);
  if (nodeId) waitQuery.set("nodeId", nodeId);
  const waitUrl = `${appBaseUrl()}/api/twilio/voice/queue/wait?${waitQuery.toString()}`;

  let playUrl: string | null = null;
  if (companyId) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { queueWaitClipId: true },
    });
    if (company?.queueWaitClipId) {
      const { resolveVoiceClipPlayUrl } = await import("@/lib/voice/ivr");
      playUrl = await resolveVoiceClipPlayUrl(company.queueWaitClipId, companyId);
    }
  }

  if (voicemailDigit) {
    const gather = response.gather({
      numDigits: 1,
      timeout: 3,
      action: waitUrl,
      method: "POST",
    });
    // Brief prompt so callers know the escape key even when wait music plays.
    gather.say(`Press ${voicemailDigit} at any time to leave a voicemail.`);
    if (playUrl) {
      gather.play({ loop: 0 }, playUrl);
    } else {
      gather.say("Please hold. An agent will be with you shortly.");
      gather.pause({ length: 8 });
    }
    // If gather times out without a digit, restart wait music.
    response.redirect({ method: "POST" }, waitUrl);
    return response.toString();
  }

  if (playUrl) {
    response.play({ loop: 0 }, playUrl);
    return response.toString();
  }

  response.say("Please hold. An agent will be with you shortly.");
  response.pause({ length: 8 });
  if (companyId) {
    response.redirect({ method: "POST" }, waitUrl);
  }
  return response.toString();
}

/** Hold music TwiML for mid-call hold — uses the company-configured hold clip. */
export async function buildHoldMusicTwiml(companyId: string | null) {
  const VoiceResponse = twilio.twiml.VoiceResponse;
  const response = new VoiceResponse();

  if (companyId) {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { holdMusicClipId: true },
    });
    if (company?.holdMusicClipId) {
      const { resolveVoiceClipPlayUrl } = await import("@/lib/voice/ivr");
      const playUrl = await resolveVoiceClipPlayUrl(company.holdMusicClipId, companyId);
      if (playUrl) {
        response.play({ loop: 0 }, playUrl);
        return response.toString();
      }
    }
  }

  response.say("Please remain on the line.");
  response.pause({ length: 8 });
  if (companyId) {
    response.redirect(
      `${appBaseUrl()}/api/twilio/voice/hold/music?companyId=${encodeURIComponent(companyId)}`
    );
  }
  return response.toString();
}
