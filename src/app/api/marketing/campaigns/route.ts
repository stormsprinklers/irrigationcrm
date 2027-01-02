import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { saveRevision, validateRevision } from "@/lib/marketing/campaign-revision";
import { overBudget, limitMessage } from "@/lib/marketing/sms-budget";
import { NextRequest, NextResponse } from "next/server";
import { CampaignChannel, CampaignStatus, CampaignType } from "@prisma/client";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { previewAudience } from "@/lib/marketing/audience";
import type { AudienceFilters } from "@/lib/marketing/types";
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
        _count: { select: { enrollments: true } },
        steps: { select: { id: true }, take: 1 },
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
        enrollmentCount: c._count.enrollments,
        stepCount: c.steps.length,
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
    if (!body || typeof body !== "object" || Array.isArray(body)) return badRequestResponse("Invalid campaign");
    const {
      name,
      channel,
      subject,
      bodyText,
      bodyHtml,
      listId,
      scheduledAt,
      audienceFilters,
      aiPrompt,
      dripSettings,
      steps,
    } = body;

    if (body.listOnly && (body.type !== "BLAST" || !listId || scheduledAt || audienceFilters || body.revision)) {
      return badRequestResponse("Select a contact list for this draft");
    }
    if (typeof name !== "string" || !name.trim() || !channel || typeof bodyText !== "string" || !bodyText.trim()) {
      return badRequestResponse("name, channel, and bodyText are required");
    }
    if (!Object.values(CampaignChannel).includes(channel)) {
      return badRequestResponse("Invalid channel");
    }

    if (channel === "SMS" || Array.isArray(steps)) {
      const company = await prisma.company.findUniqueOrThrow({ where: { id: user.companyId }, select: { name: true } });
      if ((channel === "SMS" && overBudget(company.name, String(bodyText))) ||
          (Array.isArray(steps) && steps.some(step => (step.channel ?? channel) === "SMS" && overBudget(company.name, String(step.bodyText ?? ""))))) {
        return badRequestResponse(limitMessage);
      }
    }
    const campaignType = body.type === "BLAST" ? CampaignType.BLAST : CampaignType.DRIP;
    if (listId != null && (typeof listId !== "string" || !await prisma.contactList.findFirst({
      where: { id: listId, companyId: user.companyId }, select: { id:true },
    }))) return badRequestResponse("Unknown contact list");
    if (body.revision) {
      const owner = await prisma.company.findUniqueOrThrow({ where: {id: user.companyId}, select: {name:true} });
      const invalid = validateRevision(body.revision, owner.name, channel);
      if (invalid) return badRequestResponse(invalid);
    }

    const campaign = await prisma.$transaction(async tx => {
      const row = await tx.campaign.create({
        data: {
          companyId: user.companyId,
          name: String(name),
          type: campaignType,
          channel,
          subject: subject ?? null,
          bodyText: String(bodyText),
          bodyHtml: bodyHtml ?? null,
          listId: listId ?? null,
          audienceFilters: body.listOnly ? { requiredContactListId: listId } : audienceFilters ?? undefined,
          aiPrompt: aiPrompt ?? null,
          dripSettings: withSanitizedCampaignSenderName(dripSettings) ?? undefined,
          scheduledAt: scheduledAt ? new Date(scheduledAt) : null,
          status: scheduledAt ? CampaignStatus.SCHEDULED : CampaignStatus.DRAFT,
          steps:
            !body.revision && campaignType === CampaignType.DRIP && Array.isArray(steps)
              ? {
                  create: steps.map(
                    (
                      step: {
                        sortOrder: number;
                        channel: CampaignChannel;
                        subject?: string;
                        bodyHtml?: string;
                        bodyText: string;
                        delayDays?: number;
                      },
                      index: number
                    ) => ({
                      sortOrder: step.sortOrder ?? index,
                      channel: step.channel ?? channel,
                      subject: step.subject ?? null,
                      bodyHtml: step.bodyHtml ?? null,
                      bodyText: String(step.bodyText ?? ""),
                      delayDays: step.delayDays ?? 0,
                    })
                  ),
                }
              : undefined,
        },
        include: { steps: { orderBy: { sortOrder: "asc" } } },
      });
      if (!body.revision) return row;
      const nodes = await saveRevision(tx, row.id, body.revision, channel);
      return { ...row, nodes, revisionSaved: true };
    });

    if (!body.revision && audienceFilters?.channel && channel) {
      const preview = await previewAudience(
        user.companyId,
        channel,
        audienceFilters as AudienceFilters
      );
      return NextResponse.json({ ...campaign, audiencePreview: preview }, { status: 201 });
    }

    return NextResponse.json(campaign, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Campaign save failed" }, {status:500});
  }
}
