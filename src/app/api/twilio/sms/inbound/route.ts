import { receiveBookingText } from "@/lib/booking/storm-text";
import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { MessageDirection, Scope } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { findCustomerByPhone } from "@/lib/inbox/customer-lookup";
import {
  getTwilioWebhookUrlCandidates,
  isValidTwilioWebhookRequest,
} from "@/lib/inbox/twilio";
import { isContactBlocked, normalizePhone } from "@/lib/inbox/contacts";
import {
  optInCustomerMarketingSms,
  optOutCustomerMarketingSms,
  restoreMarketingPhone,
  suppressMarketingPhone,
} from "@/lib/marketing/opt-out";
import {
  isExactSmsStart,
  isExactSmsStop,
  marketingSmsStartReply,
  marketingSmsStopReply,
} from "@/lib/inbox/sms-opt-keywords";
import {
  findExistingSmsConversationAnyScope,
  findOrCreateSmsConversation,
  inboundSmsViaLinePrefix,
  resolveInboundSmsLine,
} from "@/lib/inbox/conversations";
import {
  parseTwilioMediaParams,
  downloadTwilioMedia,
  missingTwilioMediaItems,
} from "@/lib/inbox/twilio-media";
import { messageSharesContactInfo } from "@/lib/inbox/contact-info-detection";
import { processInboundMessageContactInfo } from "@/lib/inbox/contact-info-process";
import { notifyInboundSms } from "@/lib/notifications/in-app";
import { formatPhoneDisplay } from "@/lib/inbox/phone";
import { findOwnerAssistantByNumber } from "@/lib/owner-assistant/twilio";
import {
  handleOwnerAssistantSms,
  isAuthorizedOwnerAssistantRecipient,
} from "@/lib/owner-assistant/sms";

export const maxDuration = 60;

async function saveInboundMedia(params: {
  messageId: string;
  companyId: string;
  mediaItems: ReturnType<typeof parseTwilioMediaParams>;
}) {
  const existing = await prisma.messageMedia.findMany({
    where: { messageId: params.messageId },
    select: { fileName: true },
  });
  const missing = missingTwilioMediaItems(
    params.mediaItems,
    existing.map((item) => item.fileName)
  );

  // Persist each attachment independently. If a later download fails, Twilio's
  // retry will skip completed indexes and resume the missing ones.
  const errors: unknown[] = [];
  for (const item of missing) {
    try {
      const saved = await downloadTwilioMedia({
        mediaUrl: item.url,
        companyId: params.companyId,
        messageId: params.messageId,
        mimeType: item.contentType,
        index: item.index,
      });
      const alreadySaved = await prisma.messageMedia.findFirst({
        where: {
          messageId: params.messageId,
          fileName: { startsWith: `media-${item.index}.` },
        },
        select: { id: true },
      });
      if (!alreadySaved) {
        await prisma.messageMedia.create({
          data: { messageId: params.messageId, ...saved },
        });
      }
    } catch (error) {
      errors.push(error);
      console.error("Inbound MMS attachment could not be saved", {
        messageId: params.messageId,
        mediaIndex: item.index,
        mimeType: item.contentType,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (errors.length) throw errors[0];
}

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const params: Record<string, string> = {};
  formData.forEach((value, key) => {
    params[key] = String(value);
  });

  if (!process.env.TWILIO_AUTH_TOKEN) {
    return NextResponse.json(
      { error: "Twilio webhook authentication is not configured" },
      { status: 503 }
    );
  }
  if (!isValidTwilioWebhookRequest(request, params)) {
    console.error("Twilio SMS inbound signature validation failed", {
      urls: getTwilioWebhookUrlCandidates(request),
    });
    return NextResponse.json({ error: "Invalid signature" }, { status: 403 });
  }

  const from = params.From;
  const to = params.To;
  const body = params.Body ?? "";
  const messageSid = params.MessageSid;
  const numMedia = Number(params.NumMedia ?? "0");

  if (!from || !to) return NextResponse.json({ ok: true });

  try {
    // Private owner-assistant traffic never enters the shared company inbox.
    // The handler loads its reply recipient from protected configuration and
    // silently ignores every sender except the single authorized owner number.
    const ownerAssistant = await findOwnerAssistantByNumber(to);
    if (ownerAssistant) {
      const authorized = isAuthorizedOwnerAssistantRecipient(ownerAssistant, from);
      if (!authorized) return NextResponse.json({ ok: true });
      if (!ownerAssistant.enabled) {
        await prisma.ownerAssistantMessage.create({
          data: {
            configId: ownerAssistant.id,
            providerSid: messageSid || null,
            role: "system",
            channel: "SMS",
            content: "Inbound SMS ignored because the owner assistant was disabled.",
          },
        }).catch(() => undefined);
        return twilioSmsReply(`${ownerAssistant.name} is currently disabled.`);
      }
      try {
        await handleOwnerAssistantSms(ownerAssistant, { body, messageSid, from });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Owner assistant SMS failed";
        console.error("Owner assistant SMS failed", error);
        await prisma.ownerAssistantMessage.create({
          data: {
            configId: ownerAssistant.id,
            role: "system",
            channel: "SMS",
            content: message.slice(0, 1000),
          },
        }).catch(() => undefined);
        return twilioSmsReply(`${ownerAssistant.name} could not respond. Check its activity log in CRM settings.`);
      }
      return NextResponse.json({ ok: true });
    }

    // Any company line (Primary, tracking, agent) → that company's shared SMS inbox.
    const inboundLine = await resolveInboundSmsLine(to);
    if (!inboundLine) {
      console.error("Twilio SMS inbound: no company for To number", { to });
      return NextResponse.json({ ok: true });
    }
    const company = inboundLine.company;

    if(!params.OptOutType && /^BOOK [A-F0-9]{10}$/i.test(body.trim())){
      const reply=await receiveBookingText(company.id,from,to,body,messageSid);
      if(reply!==null)return reply ? twilioSmsReply(reply) : new NextResponse("<Response/>",{headers:{"Content-Type":"text/xml"}});
    }
    const normalizedFrom = normalizePhone(from);
    const companyName = company.name?.trim() || "Company";
    const customer = await findCustomerByPhone(company.id, normalizedFrom);
    const optOutType = params.OptOutType?.trim().toUpperCase();
    const isStop = optOutType === "STOP" || isExactSmsStop(body);
    const isStart = optOutType === "START" || isExactSmsStart(body);
    // Advanced Opt-Out has already sent Twilio's configured confirmation by the
    // time it adds OptOutType to this webhook, so do not send a second reply.
    const twilioHandledKeyword = optOutType === "STOP" || optOutType === "START";
    let keywordReply: string | null = null;

    if (isStop) {
      await suppressMarketingPhone(company.id, normalizedFrom);
      if (customer) {
        await optOutCustomerMarketingSms({
          customerId: customer.id,
          companyId: company.id,
        });
      }
      // STOP is a marketing preference, not spam. Remove only legacy auto-blocks;
      // manually blocked numbers remain blocked and continue to appear in Spam.
      await prisma.blockedContact.deleteMany({
        where: {
          companyId: company.id,
          phone: normalizedFrom,
          reason: "SMS STOP opt-out",
        },
      });
      keywordReply = marketingSmsStopReply(companyName);
    }

    if (isStart) {
      await restoreMarketingPhone(company.id, normalizedFrom);
      if (customer) {
        await optInCustomerMarketingSms({
          customerId: customer.id,
          companyId: company.id,
        });
      }
      // Preserve manual spam blocks; this only cleans up the legacy STOP block.
      await prisma.blockedContact.deleteMany({
        where: {
          companyId: company.id,
          phone: normalizedFrom,
          reason: "SMS STOP opt-out",
        },
      });
      keywordReply = marketingSmsStartReply(companyName);
    }

    const blocked = await isContactBlocked(company.id, normalizedFrom, null);
    // Keep blocked inbound messages visible in Spam without notifying or triggering flows.

    const existingConversation = await findExistingSmsConversationAnyScope({
      companyId: company.id,
      participantPhone: normalizedFrom,
    });

    let scope = existingConversation?.scope ?? Scope.EXTERNAL;

    if (!existingConversation) {
      const employee = await prisma.user.findFirst({
        where: {
          companyId: company.id,
          status: "ACTIVE",
          OR: [{ phone: normalizedFrom }, { phone: from }],
        },
        select: { id: true, name: true },
      });
      scope = customer ? Scope.EXTERNAL : employee ? Scope.INTERNAL : Scope.EXTERNAL;
    }

    const employee =
      scope === Scope.INTERNAL && !existingConversation?.title
        ? await prisma.user.findFirst({
            where: {
              companyId: company.id,
              status: "ACTIVE",
              OR: [{ phone: normalizedFrom }, { phone: from }],
            },
            select: { name: true },
          })
        : null;

    const conversation =
      existingConversation ??
      (await findOrCreateSmsConversation({
        companyId: company.id,
        scope,
        participantPhone: normalizedFrom,
        customerId: customer?.id,
        title: employee?.name,
      }));

    if (!body.trim() && numMedia <= 0) {
      return NextResponse.json({ ok: true });
    }

    const mediaItems = parseTwilioMediaParams(params);

    if (messageSid) {
      const duplicate = await prisma.message.findUnique({
        where: { twilioMessageSid: messageSid },
        select: { id: true },
      });
      if (duplicate) {
        if (mediaItems.length) {
          await saveInboundMedia({
            messageId: duplicate.id,
            companyId: company.id,
            mediaItems,
          });
        }
        return NextResponse.json({ ok: true });
      }
    }

    const contactInfoDetected =
      !blocked && scope === Scope.EXTERNAL && body.trim() ? messageSharesContactInfo(body) : false;

    const trimmedBody = body.trim() || (mediaItems.length ? "[Media message]" : "");
    const viaPrefix = inboundSmsViaLinePrefix(inboundLine);
    const storedBody =
      viaPrefix && trimmedBody ? `${viaPrefix}\n${trimmedBody}` : trimmedBody;

    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: MessageDirection.INBOUND,
        body: storedBody,
        twilioMessageSid: messageSid || null,
        contactInfoDetected,
      },
    });

    if (mediaItems.length) {
      await saveInboundMedia({
        messageId: message.id,
        companyId: company.id,
        mediaItems,
      });
    }

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        // Every customer reply reopens the thread. Blocked numbers remain
        // separated by the Spam filter rather than the Open/General state.
        ...(scope === Scope.EXTERNAL
          ? { smsOpen: true, smsClosedAt: null, smsClosedById: null }
          : {}),
        ...(customer && !conversation.customerId ? { customerId: customer.id } : {}),
      },
    });

    if (customer && !blocked && !isStop && !isStart) {
      const { advanceCustomerPipeline } = await import("@/lib/customers/pipeline");
      await advanceCustomerPipeline({
        companyId: company.id,
        customerId: customer.id,
        stage: "LEAD",
        occurredAt: message.sentAt,
        leadSource: inboundLine.phoneNumber?.trackingSource?.trim() || "SMS",
      }).catch((error) => console.error("Inbound SMS pipeline update failed", error));
    }

    if (keywordReply && !twilioHandledKeyword) {
      const automaticReply = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: MessageDirection.OUTBOUND,
          body: keywordReply,
          deliveryStatus: "sent",
        },
      });
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageAt: automaticReply.sentAt },
      });
    }

    // First-touch attribution from dialed tracking number / LSA caller match
    if (!blocked && !isStop && !isStart) void (async () => {
      try {
        const { AttributionFirstTouchMethod } = await import("@prisma/client");
        const {
          normalizeAttribution,
          recordTouchEvent,
          resolvePersonByPhone,
        } = await import("@/lib/attribution");
        const { matchGoogleLsaLeadByCallerPhone } = await import(
          "@/lib/voice/call-attribution"
        );

        const phoneRecord = inboundLine.phoneNumber;

        let trackingSource = phoneRecord?.trackingSource?.trim() || null;
        let googleLsaLeadId: string | null = null;
        let attributionMethod = "tracking_number";

        if (!trackingSource) {
          googleLsaLeadId = await matchGoogleLsaLeadByCallerPhone(
            company.id,
            normalizedFrom,
            new Date()
          );
          if (googleLsaLeadId) {
            trackingSource = "Google LSA";
            attributionMethod = "lsa_caller_match";
          }
        }

        let customerId = customer?.id ?? conversation.customerId ?? null;
        let leadId: string | null = null;
        if (!customerId) {
          const matched = await resolvePersonByPhone(company.id, normalizedFrom);
          customerId = matched.customerId;
          leadId = matched.leadId;
        }

        const normalized = normalizeAttribution({
          trackingSource: trackingSource ?? "unknown",
          attributionMethod,
          leadSource: trackingSource,
        });

        await recordTouchEvent({
          companyId: company.id,
          customerId,
          leadId,
          conversationId: conversation.id,
          eventType: "INBOUND_SMS",
          method:
            attributionMethod === "lsa_caller_match"
              ? AttributionFirstTouchMethod.LSA
              : AttributionFirstTouchMethod.SMS,
          normalized,
          phone: normalizedFrom,
          metadata: {
            trackingSource,
            googleLsaLeadId,
            dialedNumber: to,
            phoneNumberId: phoneRecord?.id ?? null,
            viaNonPrimaryLine: !inboundLine.isPrimaryLine,
          },
        });
      } catch (err) {
        console.error("SMS attribution failed", err);
      }
    })();

    if (!blocked && !isStop && !isStart) {
      // Keep the serverless invocation alive until browser/iOS push delivery has
      // been attempted. A detached promise can be terminated as soon as the
      // Twilio webhook response is returned.
      after(async () => {
        await notifyInboundSms({
          companyId: company.id,
          conversationId: conversation.id,
          fromLabel: customer?.name ?? formatPhoneDisplay(normalizedFrom),
          preview: storedBody || (mediaItems.length ? "[Media message]" : "New message"),
          scope: conversation.scope,
          participantPhone: conversation.participantPhone,
          fromPhone: normalizedFrom,
        }).catch((err) =>
          console.error("In-app notification failed for inbound SMS", err)
        );
      });
    }

    if (contactInfoDetected) {
      void processInboundMessageContactInfo(message.id).catch((err) =>
        console.error("SMS contact info processing failed", err)
      );
    }

    if (!blocked && trimmedBody && !isStop && !isStart) {
      after(async () => {
        try {
          const { advanceWaitOnCustomerReply } = await import("@/lib/marketing/flow-engine");
          await advanceWaitOnCustomerReply({
            companyId: company.id,
            customerId: customer?.id,
            fromPhone: normalizedFrom,
            text: trimmedBody,
            channel: "sms",
            receivedAt: message.sentAt,
          });
        } catch (err) {
          console.error("Campaign wait reply processing failed", err);
        }
      });
    }

    return keywordReply && !twilioHandledKeyword
      ? twilioSmsReply(keywordReply)
      : NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Twilio SMS inbound handler error", error);
    return NextResponse.json({ error: "Handler failed" }, { status: 500 });
  }
}

function twilioSmsReply(message: string) {
  const escaped = message
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return new NextResponse(
    `<?xml version="1.0" encoding="UTF-8"?><Response><Message>${escaped}</Message></Response>`,
    { headers: { "Content-Type": "text/xml" } }
  );
}
