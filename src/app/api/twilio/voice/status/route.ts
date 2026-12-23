import { NextRequest, NextResponse } from "next/server";
import { CallDirection, CallSessionStatus, Scope } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseTwilioWebhook } from "@/lib/voice/webhook";
import { isContactBlocked, normalizePhone } from "@/lib/inbox/contacts";
import { findCustomerByPhone } from "@/lib/inbox/customer-lookup";
import { getCompanyByTwilioPhone } from "@/lib/inbox/conversations";
import { resolveInboundCallAttribution } from "@/lib/voice/call-attribution";
import { syncCallConversionFromLog } from "@/lib/voice/call-conversion";
import { isVoicemailDisposition } from "@/lib/voice/call-history";

export async function POST(request: NextRequest) {
  const params = await parseTwilioWebhook(request);
  if (!params) return NextResponse.json({ error: "Invalid signature" }, { status: 403 });

  const callSid = params.CallSid;
  const parentCallSid = params.ParentCallSid;
  const sessionCallSid = parentCallSid || callSid;
  const callStatus = params.CallStatus;
  const from = params.From ?? "";
  const to = params.To ?? "";
  const duration = params.CallDuration ? parseInt(params.CallDuration, 10) : null;

  if (!callSid) return NextResponse.json({ ok: true });

  // A rehearsal must not become a customer interaction or a marketing conversion.
  if (to && from && await prisma.callFlowNode.findFirst({
    where:{type:"AI_RECEPTIONIST",AND:[
      {config:{path:["mode"],equals:"csr-rehearsal-v1"}},
      {config:{path:["number"],equals:to}},
      {config:{path:["tester"],equals:normalizePhone(from)}},
      {config:{path:["enabled"],equals:true}}
    ]},select:{id:true}
  })) return NextResponse.json({ok:true});

  const session = await prisma.callSession.findUnique({
    where: { callSid: sessionCallSid },
    select: {
      id: true,
      companyId: true,
      direction: true,
      fromNumber: true,
      toNumber: true,
      customerId: true,
      assignedUserId: true,
      phoneNumberId: true,
      queueEnteredAt: true,
    },
  });

  if (session) {
    const stillQueued = Boolean(session.queueEnteredAt);
    const sessionStatus =
      callStatus === "completed"
        ? CallSessionStatus.COMPLETED
        : stillQueued
          ? CallSessionStatus.RINGING
          : callStatus === "in-progress"
            ? CallSessionStatus.IN_PROGRESS
            : callStatus === "ringing"
              ? CallSessionStatus.RINGING
              : undefined;

    await prisma.callSession.update({
      where: { id: session.id },
      data: {
        ...(sessionStatus ? { status: sessionStatus } : {}),
        ...(callStatus === "completed"
          ? { endedAt: new Date(), queueEnteredAt: null }
          : {}),
      },
    });
  }

  let company = session
    ? await prisma.company.findUnique({ where: { id: session.companyId } })
    : await getCompanyByTwilioPhone(to);

  let direction = session?.direction ?? CallDirection.INBOUND;
  let fromNumber = session?.fromNumber ?? normalizePhone(from);
  let toNumber = session?.toNumber ?? to;
  let customerId = session?.customerId ?? null;
  let userId = session?.assignedUserId ?? null;

  if (!company) {
    company = await getCompanyByTwilioPhone(from);
    if (company) {
      direction = CallDirection.OUTBOUND;
      fromNumber = normalizePhone(from);
      toNumber = normalizePhone(to);
    }
  }

  if (!company) return NextResponse.json({ ok: true });

  const logLookupSid = sessionCallSid;
  const existing =
    (await prisma.callLog.findUnique({ where: { twilioCallSid: logLookupSid } })) ??
    (session
      ? await prisma.callLog.findFirst({
          where: { sessionId: session.id },
          orderBy: { startedAt: "desc" },
        })
      : null);

  if (existing) {
    const keepAsVoicemail =
      isVoicemailDisposition(existing.dispositionNote) ||
      existing.status.toLowerCase() === "no-answer";
    await prisma.callLog.update({
      where: { id: existing.id },
      data: {
        status: keepAsVoicemail ? "no-answer" : callStatus,
        durationSec: duration ?? existing.durationSec,
        endedAt: callStatus === "completed" ? new Date() : existing.endedAt,
        ...(keepAsVoicemail && !existing.dispositionNote
          ? { dispositionNote: "Voicemail" }
          : {}),
        ...(session?.id && !existing.sessionId ? { sessionId: session.id } : {}),
        ...(!keepAsVoicemail && userId && !existing.userId ? { userId } : {}),
        ...(session?.phoneNumberId && !existing.phoneNumberId
          ? { phoneNumberId: session.phoneNumberId }
          : {}),
      },
    });

    if (direction === CallDirection.INBOUND && !keepAsVoicemail) {
      void syncCallConversionFromLog(existing.id, {
        answeredByUserId: userId,
      }).catch(() => {});
    }

    return NextResponse.json({ ok: true });
  }

  if (direction === CallDirection.INBOUND) {
    const normalizedFrom = normalizePhone(from);
    const blocked = await isContactBlocked(company.id, normalizedFrom, null);
    if (blocked) return NextResponse.json({ ok: true });

    if (!customerId) {
      const customer = await findCustomerByPhone(company.id, normalizedFrom);
      customerId = customer?.id ?? null;
    }

    fromNumber = normalizedFrom;
  } else if (!customerId) {
    const customer = await findCustomerByPhone(company.id, toNumber);
    customerId = customer?.id ?? null;
  }

  let attribution = null;
  if (direction === CallDirection.INBOUND) {
    attribution = await resolveInboundCallAttribution({
      companyId: company.id,
      callerNumber: fromNumber,
      dialedNumber: toNumber,
      phoneNumberId: session?.phoneNumberId,
    });
  }

  const created = await prisma.callLog.create({
    data: {
      companyId: company.id,
      scope: Scope.EXTERNAL,
      direction,
      fromNumber,
      toNumber,
      customerId,
      userId,
      twilioCallSid: logLookupSid,
      sessionId: session?.id ?? null,
      phoneNumberId: attribution?.phoneNumberId ?? session?.phoneNumberId ?? null,
      trackingSource: attribution?.trackingSource ?? null,
      attributionMethod: attribution?.method ?? undefined,
      googleLsaLeadId: attribution?.googleLsaLeadId ?? null,
      status: callStatus,
      durationSec: duration,
      endedAt: callStatus === "completed" ? new Date() : null,
    },
  });

  if (direction === CallDirection.INBOUND) {
    void syncCallConversionFromLog(created.id, {
      answeredByUserId: userId,
      attribution,
    }).catch(() => {});
  }

  return NextResponse.json({ ok: true });
}
