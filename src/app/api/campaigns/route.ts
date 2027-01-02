import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { NextRequest, NextResponse } from "next/server";
import { CampaignChannel, CampaignStatus, CampaignType } from "@prisma/client";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { uniqueCampaignRecipientCount } from "@/lib/marketing/stats";
import { withSanitizedCampaignSenderName } from "@/lib/marketing/sender";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();

    const campaigns = await prisma.campaign.findMany({
      where: { companyId: user.companyId },
      include: {
        list: { select: { id: true, name: true } },
        recipients: { select: { id: true, customerId: true, email: true, phone: true } },
      },
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      campaigns: campaigns.map((c) => ({
        id: c.id,
        name: c.name,
        type: c.type,
        channel: c.channel,
        status: c.status,
        subject: c.subject,
        list: c.list,
        recipientCount: uniqueCampaignRecipientCount(c.recipients),
        scheduledAt: c.scheduledAt?.toISOString() ?? null,
        sentAt: c.sentAt?.toISOString() ?? null,
        statsJson: c.statsJson,
        createdAt: c.createdAt.toISOString(),
      })),
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const body = await request.json();
    const { name, channel, subject, bodyText, bodyHtml, listId, scheduledAt, type, audienceFilters, aiPrompt, dripSettings } = body;

    if (!name || !channel || !bodyText) {
      return badRequestResponse("name, channel, and bodyText are required");
    }
    if (!Object.values(CampaignChannel).includes(channel)) {
      return badRequestResponse("Invalid channel");
    }

    if (listId != null && (typeof listId !== "string" || !await prisma.contactList.findFirst({
      where: { id: listId, companyId: user.companyId }, select: { id: true },
    }))) return badRequestResponse("Unknown contact list");
    const campaign = await prisma.campaign.create({
      data: {
        companyId: user.companyId,
        name: String(name),
        type: type && Object.values(CampaignType).includes(type) ? type : CampaignType.BLAST,
        channel,
        subject: subject ?? null,
        bodyText: String(bodyText),
        bodyHtml: bodyHtml ?? null,
        listId: listId ?? null,
        audienceFilters: audienceFilters ?? undefined,
        aiPrompt: aiPrompt ?? null,
        dripSettings: withSanitizedCampaignSenderName(dripSettings) ?? undefined,
        scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
        status: scheduledAt ? CampaignStatus.SCHEDULED : CampaignStatus.DRAFT,
      },
    });

    return NextResponse.json(campaign, { status: 201 });
  } catch {
    return unauthorizedResponse();
  }
}
