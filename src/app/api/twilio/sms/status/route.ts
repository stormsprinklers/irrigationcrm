import { suppressMarketingPhone } from "@/lib/marketing/opt-out";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { parseTwilioWebhook } from "@/lib/voice/webhook";
import { formatSmsDeliveryFailure } from "@/lib/inbox/sms-delivery";

const STATUS_MAP: Record<string, string> = {
  queued: "queued",
  sending: "sending",
  sent: "sent",
  delivered: "delivered",
  undelivered: "undelivered",
  failed: "failed",
  receiving: "receiving",
  received: "received",
};

export async function POST(request: NextRequest) {
  const params = await parseTwilioWebhook(request);
  if (!params) return NextResponse.json({ error: "Invalid signature" }, { status: 403 });

  const messageSid = params.MessageSid;
  const messageStatus = params.MessageStatus?.toLowerCase();

  if (!messageSid || !messageStatus) {
    return NextResponse.json({ ok: true });
  }

  const deliveryStatus = STATUS_MAP[messageStatus] ?? messageStatus;
  const errorCode = params.ErrorCode?.trim() || null;
  const errorMessage = params.ErrorMessage?.trim() || null;
  const terminalFailure =
    messageStatus === "failed" || messageStatus === "undelivered";

  if (terminalFailure && errorCode === "21610" && params.To) {
    const message = await prisma.message.findUnique({
      where: { twilioMessageSid: messageSid },
      select: { conversation: { select: { companyId: true } } },
    });
    const companyId = message?.conversation.companyId ?? (await prisma.campaignRecipient.findFirst({
      where: { twilioMessageSid: messageSid },
      select: { campaign: { select: { companyId: true } } },
    }))?.campaign.companyId;
    if (companyId) await suppressMarketingPhone(companyId, params.To);
  }

  await prisma.message.updateMany({
    where: { twilioMessageSid: messageSid },
    data: {
      deliveryStatus,
      ...(terminalFailure
        ? {
            deliveryErrorCode: errorCode,
            deliveryError: errorMessage,
          }
        : messageStatus === "delivered"
          ? {
              deliveryErrorCode: null,
              deliveryError: null,
            }
          : {}),
    },
  });

  if (messageStatus === "delivered" || messageStatus === "failed" || messageStatus === "undelivered") {
    const recipientStatus = messageStatus === "delivered" ? "delivered" : "failed";
    const recipient = await prisma.campaignRecipient.findFirst({
      where: { twilioMessageSid: messageSid },
    });
    if (recipient) {
      const failure = formatSmsDeliveryFailure({
        deliveryStatus,
        deliveryErrorCode: errorCode,
        deliveryError: errorMessage,
      });
      await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: recipientStatus,
          ...(messageStatus === "delivered" ? { deliveredAt: new Date() } : {}),
          ...(messageStatus !== "delivered"
            ? {
                error: failure.hint
                  ? `${failure.detail}. ${failure.hint}`
                  : failure.detail,
              }
            : {}),
        },
      });

      const all = await prisma.campaignRecipient.findMany({
        where: { campaignId: recipient.campaignId },
        select: { status: true, openedAt: true, clickCount: true },
      });
      const current = await prisma.campaign.findUnique({
        where: { id: recipient.campaignId },
        select: { statsJson: true },
      });
      const { buildCampaignStats, mergeCampaignStatsJson } = await import("@/lib/marketing/stats");
      const stats = mergeCampaignStatsJson(current?.statsJson, buildCampaignStats(all));
      await prisma.campaign.update({
        where: { id: recipient.campaignId },
        data: { statsJson: stats },
      });
    }
  }

  return NextResponse.json({ ok: true });
}
