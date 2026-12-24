import { NextRequest, NextResponse } from "next/server";
import { ReceptionistCallStatus } from "@prisma/client";
import {
  createToolBearer,
  extractBearer,
  verifyStreamToken,
} from "@/lib/ai-receptionist/auth";
import { ensureReceptionistCallLog } from "@/lib/ai-receptionist/call-log";
import { buildReceptionistSystemPrompt } from "@/lib/ai-receptionist/prompt";
import {
  AI_RECEPTIONIST_TAG,
  V1_RECEPTIONIST_TOOLS,
  type AiReceptionistNodeConfig,
  type ReceptionistConversationState,
  type ReceptionistToolName,
} from "@/lib/ai-receptionist/types";
import { pilotMatches } from "@/lib/ai-receptionist/pilot-service";
import { pilotTag, rehearsalPrompt, rehearsalTools, schemas } from "@/lib/ai-receptionist/pilot";
import { toolArgSchemas } from "@/lib/ai-receptionist/tools";
import { findCustomerByPhone } from "@/lib/inbox/customer-lookup";
import { normalizePhone } from "@/lib/inbox/contacts";
import { prisma } from "@/lib/prisma";
import { z } from "zod";

const bodySchema = z.object({
  token: z.string().min(10),
});

export async function POST(request: NextRequest) {
  try {
    const json = await request.json();
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: "token required" }, { status: 400 });
    }

    const claims = verifyStreamToken(parsed.data.token);
    if (!claims?.nodeId || !claims.flowId || !claims.from || !claims.callSid) {
      return NextResponse.json({ error: "Invalid or expired stream token" }, { status: 401 });
    }

    const company = await prisma.company.findUnique({
      where: { id: claims.companyId },
      select: {
        id: true,
        name: true,
        timezone: true,
        aiReceptionistEnabled: true,
        aiReceptionistMaxMinutes: true,
        aiReceptionistTone: true,
        aiReceptionistPolicies: true,
        aiReceptionistKnowledge: true,
        businessHours: true,
      },
    });

    if (!company?.aiReceptionistEnabled) {
      return NextResponse.json({ error: "AI receptionist disabled" }, { status: 403 });
    }

    const node = await prisma.callFlowNode.findFirst({
      where: { id: claims.nodeId, flowId: claims.flowId, type:"AI_RECEPTIONIST", flow:{companyId:claims.companyId} },
    });
    if (!node) return NextResponse.json({error:"Unknown route"},{status:403});
    const pilot = (node.config as {mode?:string}|null)?.mode===pilotTag;
    if (pilot && !pilotMatches(node.config,claims.to,normalizePhone(claims.from))) {
      return NextResponse.json({error:"Test caller required"},{status:403});
    }
    const nodeConfig = (node?.config ?? {}) as AiReceptionistNodeConfig;
    const allowedTools = (
      Array.isArray(nodeConfig.allowedTools)
        ? nodeConfig.allowedTools.filter((t): t is ReceptionistToolName =>
            (V1_RECEPTIONIST_TOOLS as readonly string[]).includes(t)
          )
        : ["transfer_to_human","fallback_voicemail"]
    ) as ReceptionistToolName[];

    const fromE164 = normalizePhone(claims.from);
    const matched = pilot ? null : await findCustomerByPhone(claims.companyId, fromE164);

    let upcomingJobs: Array<{ id: string; title: string; startAt: string; status: string }> = [];
    let primaryAddress: string | null = null;
    if (matched) {
      const [jobs, property] = await Promise.all([
        prisma.visit.findMany({
          where: {
            companyId: claims.companyId,
            customerId: matched.id,
            status: { not: "CANCELLED" },
            startAt: { gte: new Date() },
          },
          orderBy: { startAt: "asc" },
          take: 5,
          select: { id: true, title: true, startAt: true, status: true },
        }),
        prisma.customerProperty.findFirst({
          where: { customerId: matched.id, companyId: claims.companyId },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
        }),
      ]);
      upcomingJobs = jobs.map((j) => ({
        id: j.id,
        title: j.title,
        startAt: j.startAt.toISOString(),
        status: j.status,
      }));
      primaryAddress = [property?.address, property?.city, property?.zip]
        .filter(Boolean)
        .join(", ");
    }

    const conversation: ReceptionistConversationState = {
      customerId: matched?.id ?? null,
      propertyId: null,
    };

    const receptionistCall = await prisma.receptionistCall.upsert({
      where: { callSid: claims.callSid },
      create: {
        companyId: claims.companyId,
        callSid: claims.callSid,
        callSessionId: claims.callSessionId,
        flowId: claims.flowId,
        nodeId: claims.nodeId,
        status: ReceptionistCallStatus.ACTIVE,
        fromE164,
        toE164: claims.to ? normalizePhone(claims.to) : null,
        customerId: matched?.id,
        conversationJson: pilot ? {pilot:true} : conversation,
      },
      update: {
        status: ReceptionistCallStatus.ACTIVE,
        flowId: claims.flowId,
        nodeId: claims.nodeId,
        customerId: matched?.id ?? undefined,
      },
    });

    if (!pilot) await ensureReceptionistCallLog({
      companyId: claims.companyId,
      callSid: claims.callSid,
      fromE164,
      toE164: claims.to ? normalizePhone(claims.to) : null,
      customerId: matched?.id ?? null,
      callSessionId: claims.callSessionId ?? null,
      receptionistCallId: receptionistCall.id,
    });

    const rawMax = nodeConfig.maxCallMinutes ?? company.aiReceptionistMaxMinutes ?? 12;
    // Clamp: treat accidental huge values as minutes still, never seconds.
    const maxMinutes = Math.min(45, Math.max(5, Number(rawMax) || 12));
    const instructions = pilot ? rehearsalPrompt(company.name,company.timezone||"America/Denver",company.aiReceptionistKnowledge,company.aiReceptionistTone) : buildReceptionistSystemPrompt({
      company: {
        name: company.name,
        timezone: company.timezone,
        tone: company.aiReceptionistTone,
        policies: company.aiReceptionistPolicies,
        knowledge: company.aiReceptionistKnowledge,
      },
      callerPhone: fromE164,
      customer: matched
        ? {
            id: matched.id,
            name: matched.name,
            phone: matched.phone,
            doNotService: matched.doNotService,
            primaryAddress,
            upcomingJobs,
          }
        : null,
      conversation,
      discloseScript: nodeConfig.discloseScript,
      maxCallMinutes: maxMinutes,
    });

    const toolBearer = createToolBearer({
      companyId: claims.companyId,
      callSid: claims.callSid,
      receptionistCallId: receptionistCall.id,
    });

    return NextResponse.json({
      receptionistCallId: receptionistCall.id,
      companyId: claims.companyId,
      callSid: claims.callSid,
      voice: pilot ? "coral" : nodeConfig.voice ?? "alloy",
      maxCallMinutes: maxMinutes,
      instructions,
      ...(pilot ? {rehearsalGreeting: `Thanks for calling ${company.name}! How can I help you today?`} : {}),
      tools: pilot ? schemas(rehearsalTools) : schemas(Object.fromEntries(
        allowedTools.filter(t=>t!=="send_confirmation_text").map(t=>[t,toolArgSchemas[t]])
      )),
      toolBearer,
      tag: AI_RECEPTIONIST_TAG,
    });
  } catch (err) {
    console.error("AI receptionist session error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Session failed" },
      { status: 500 }
    );
  }
}

/** Optional: allow Authorization stream token instead of body for health checks */
export async function GET(request: NextRequest) {
  const token = extractBearer(request.headers.get("authorization"));
  if (!token || !verifyStreamToken(token)) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
