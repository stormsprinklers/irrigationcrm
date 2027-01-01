import { fieldHistoryWindow } from "@/lib/field/access";
import { NextRequest, NextResponse } from "next/server";
import { Channel, Scope } from "@prisma/client";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { isFieldRole } from "@/lib/employees";
import { listEligibleCustomerIdsForFieldSms, FIELD_CUSTOMER_COMMS_FORBIDDEN } from "@/lib/field/access";
import { prisma } from "@/lib/prisma";
import { isContactBlocked, normalizePhone } from "@/lib/inbox/contacts";
import { sendSms } from "@/lib/inbox/twilio";
import { prefixOutboundSmsWithCompanyName } from "@/lib/inbox/sms-company-prefix";
import { outboundCommsErrorResponse } from "@/lib/communications/outbound-guard";
import { findOrCreateSmsConversation } from "@/lib/inbox/conversations";
import { resolveCustomerIdForSmsPhone } from "@/lib/inbox/customer-lookup";
import { twilioSmsStatusCallbackUrl } from "@/lib/app-url";
import type { PendingAttachment } from "@/lib/inbox/attachments";
import { prepareSmsMediaDelivery } from "@/lib/inbox/sms-media-delivery";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);

    const where: {
      companyId: string;
      channel: typeof Channel.SMS;
      scope: typeof Scope.EXTERNAL;
      customerId?: { in: string[] };
    } = {
      companyId: user.companyId,
      channel: Channel.SMS,
      scope: Scope.EXTERNAL,
    };

    if (isFieldRole(user.role)) {
      const eligible = await listEligibleCustomerIdsForFieldSms(user);
      if (!eligible.length) {
        return NextResponse.json([]);
      }
      where.customerId = { in: eligible };
    }

    const sentAt = fieldHistoryWindow(user);
    const conversations = await prisma.conversation.findMany({
      where: { ...where, ...(sentAt ? { messages: { some: { sentAt } } } : {}) },
      include: {
        customer: true,
        messages: {
          where: { sentAt },
          orderBy: { sentAt: "desc" },
          take: 1,
          include: { media: true },
        },
      },
      orderBy: { lastMessageAt: "desc" },
    });

    return NextResponse.json(conversations);
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json();
    const to = String(body.to ?? "");
    const messageBody = String(body.body ?? "");
    const customerId = body.customerId ? String(body.customerId) : undefined;
    const media = (Array.isArray(body.media) ? body.media : []) as PendingAttachment[];

    if (!to) return badRequestResponse("Recipient phone required");

    if (isFieldRole(user.role)) {
      const eligible = await listEligibleCustomerIdsForFieldSms(user);
      const resolvedCustomerId = await resolveCustomerIdForSmsPhone(
        user.companyId,
        normalizePhone(to),
        customerId
      );
      if (!resolvedCustomerId || !eligible.includes(resolvedCustomerId)) {
        return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
      }
    }

    const company = await prisma.company.findUnique({ where: { id: user.companyId } });
    const { getCompanyCallerId } = await import("@/lib/voice/company-phone");
    const fromNumber =
      (await getCompanyCallerId(user.companyId)) ?? company?.twilioPhone ?? null;
    if (!fromNumber) return badRequestResponse("Twilio phone not configured");

    const normalizedTo = normalizePhone(to);
    const blocked = await isContactBlocked(user.companyId, normalizedTo, null);
    if (blocked) return forbiddenResponse("Contact is blocked");

    const delivery = prepareSmsMediaDelivery({
      companyId: user.companyId,
      body: messageBody,
      media,
      publicBaseUrl: company?.customerBaseUrl,
    });

    if (!delivery.body && !delivery.mediaUrls.length) {
      return badRequestResponse("Message body or media required");
    }

    const resolvedCustomerId = await resolveCustomerIdForSmsPhone(
      user.companyId,
      normalizedTo,
      customerId
    );

    const statusCallback = twilioSmsStatusCallbackUrl(request.nextUrl.origin);
    const twilioMessage = await sendSms({
      companyId: user.companyId,
      from: fromNumber,
      to: normalizedTo,
      body: delivery.body,
      mediaUrl: delivery.mediaUrls.length ? delivery.mediaUrls : undefined,
      statusCallback,
    });

    const conversation = await findOrCreateSmsConversation({
      companyId: user.companyId,
      scope: Scope.EXTERNAL,
      participantPhone: normalizedTo,
      customerId: resolvedCustomerId,
    });

    const saved = await prisma.$transaction(async (tx) => {
      const message = await tx.message.create({
        data: {
          conversationId: conversation.id,
          senderId: user.id,
          direction: "OUTBOUND",
          body:
            prefixOutboundSmsWithCompanyName(company?.name ?? "", messageBody.trim()) ||
            (media.length ? "[Media message]" : ""),
          twilioMessageSid: twilioMessage.sid,
          deliveryStatus: "queued",
          ...(media.length
            ? {
                media: {
                  create: media.map((item) => ({
                    blobUrl: item.blobUrl,
                    fileName: item.fileName,
                    mimeType: item.mimeType,
                    sizeBytes: item.sizeBytes,
                  })),
                },
              }
            : {}),
        },
        include: {
          media: true,
          sender: { select: { id: true, name: true, email: true } },
        },
      });
      const updatedConversation = await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: message.sentAt,
          smsOpen: true,
          smsClosedAt: null,
          smsClosedById: null,
        },
      });
      return { conversation: updatedConversation, message };
    });

    return NextResponse.json(saved);
  } catch (error) {
    const commsDisabled = outboundCommsErrorResponse(error);
    if (commsDisabled) return commsDisabled;
    console.error(error);
    const message = error instanceof Error ? error.message : "Failed to send SMS";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
