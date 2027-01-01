import { fieldHistoryWindow } from "@/lib/field/access";
import { NextRequest, NextResponse } from "next/server";
import { MessageDirection } from "@prisma/client";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { twilioSmsStatusCallbackUrl } from "@/lib/app-url";
import { isSmsNotDelivered } from "@/lib/inbox/sms-delivery";
import { sendSms } from "@/lib/inbox/twilio";
import { outboundCommsErrorResponse } from "@/lib/communications/outbound-guard";
import { prisma } from "@/lib/prisma";
import { prepareSmsMediaDelivery } from "@/lib/inbox/sms-media-delivery";
import {
  describeSmsSendError,
  SmsSentButNotRecordedError,
} from "@/lib/inbox/sms-send-error";

type Ctx = { params: Promise<{ messageId: string }> };

/**
 * Re-send a failed / undelivered outbound SMS as a new message in the same thread.
 */
export async function POST(_request: NextRequest, context: Ctx) {
  try {
    const user = await requireSessionUser();
    const { messageId } = await context.params;

    const original = await prisma.message.findFirst({
      where: { id: messageId },
      include: {
        media: true,
        conversation: {
          select: {
            id: true,
            companyId: true,
            participantPhone: true,
            channel: true,
            customerId: true,
            scope: true,
          },
        },
      },
    });

    if (!original || original.conversation.companyId !== user.companyId) {
      return NextResponse.json({ error: "Message not found" }, { status: 404 });
    }

    const { canAccessFieldSmsConversation, FIELD_CUSTOMER_COMMS_FORBIDDEN } = await import(
      "@/lib/field/access"
    );
    const window = original.conversation.scope === "EXTERNAL" ? fieldHistoryWindow(user) : undefined;
    if ((window && (original.sentAt < window.gte || original.sentAt > window.lte)) ||
        !(await canAccessFieldSmsConversation(user, original.conversation))) {
      return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
    }
    if (original.direction !== MessageDirection.OUTBOUND) {
      return badRequestResponse("Only outbound messages can be resent");
    }
    if (!isSmsNotDelivered(original.deliveryStatus)) {
      return badRequestResponse("Only failed or undelivered messages can be resent");
    }

    const to = original.conversation.participantPhone?.trim();
    if (!to) {
      return badRequestResponse("Conversation has no recipient phone number");
    }

    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
      select: { twilioPhone: true, customerBaseUrl: true },
    });
    const { getCompanyCallerId } = await import("@/lib/voice/company-phone");
    const fromNumber =
      (await getCompanyCallerId(user.companyId)) ?? company?.twilioPhone ?? null;
    if (!fromNumber) {
      return badRequestResponse(
        "No outbound SMS number configured — set a Primary phone number for this company"
      );
    }

    const bodyText =
      original.body === "[Media message]" ? "" : original.body;
    const delivery = prepareSmsMediaDelivery({
      companyId: user.companyId,
      body: bodyText,
      media: original.media.map((item) => ({
        blobUrl: item.blobUrl,
        fileName: item.fileName ?? "media",
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes ?? Number.MAX_SAFE_INTEGER,
      })),
      publicBaseUrl: company?.customerBaseUrl,
    });

    let twilioMessage;
    try {
      twilioMessage = await sendSms({
        companyId: user.companyId,
        from: fromNumber,
        to,
        body: delivery.body,
        mediaUrl: delivery.mediaUrls.length ? delivery.mediaUrls : undefined,
        statusCallback: twilioSmsStatusCallbackUrl(),
      });
    } catch (err) {
      const outbound = outboundCommsErrorResponse(err);
      if (outbound) return outbound;
      console.error("SMS resend failed", err);
      const details = describeSmsSendError(err);
      return NextResponse.json(
        { error: details.error, code: details.code },
        { status: details.status }
      );
    }

    let message;
    try {
      message = await prisma.message.create({
        data: {
          conversationId: original.conversation.id,
          senderId: user.id,
          direction: "OUTBOUND",
          body: original.body,
          twilioMessageSid: twilioMessage.sid,
          deliveryStatus: "queued",
          ...(original.media.length
            ? {
                media: {
                  create: original.media.map((item) => ({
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
    } catch (error) {
      throw new SmsSentButNotRecordedError(twilioMessage.sid, error);
    }

    await prisma.conversation.update({
      where: { id: original.conversation.id },
      data: {
        lastMessageAt: new Date(),
        smsOpen: true,
        smsClosedAt: null,
        smsClosedById: null,
      },
    }).catch((error) => {
      console.error("Resent SMS saved, but conversation state was not updated", {
        conversationId: original.conversation.id,
        providerMessageSid: twilioMessage.sid,
        error,
      });
    });

    return NextResponse.json({ message, resentFromId: original.id });
  } catch (err) {
    if (err instanceof Error && err.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    const outbound = outboundCommsErrorResponse(err);
    if (outbound) return outbound;
    if (err instanceof SmsSentButNotRecordedError) {
      console.error("Resent SMS accepted by Twilio but not saved in Radar", {
        providerMessageSid: err.providerMessageSid,
        error: err.originalError,
      });
    } else {
      console.error("SMS resend could not be recorded", err);
    }
    const details = describeSmsSendError(err);
    return NextResponse.json(
      { error: details.error, code: details.code },
      { status: details.status }
    );
  }
}
