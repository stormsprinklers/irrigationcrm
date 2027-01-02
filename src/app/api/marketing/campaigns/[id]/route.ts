import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { saveRevision, validateRevision } from "@/lib/marketing/campaign-revision";
import { overBudget, limitMessage } from "@/lib/marketing/sms-budget";
import { smsUnits, smsCost } from "@/lib/marketing/sms-budget";
import { NextRequest, NextResponse } from "next/server";
import { CampaignStatus, CampaignType } from "@prisma/client";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import {
  archiveCampaign,
  assertCampaignEditable,
  unarchiveCampaign,
} from "@/lib/marketing/campaign-actions";
import { isCampaignEditable } from "@/lib/marketing/campaign-lifecycle";
import { withSanitizedCampaignSenderName } from "@/lib/marketing/sender";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const { id } = await params;

    const campaign = await prisma.campaign.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        list: { select: { id: true, name: true } },
        steps: { orderBy: { sortOrder: "asc" } },
        flowNodes: { orderBy: { sortOrder: "asc" } },
        enrollments: {
          select: {
            id: true,
            status: true,
            currentStepIndex: true,
            currentNodeId: true,
            nextSendAt: true,
            customer: { select: { id: true, name: true, email: true } },
          },
          take: 200,
          orderBy: { updatedAt: "desc" },
        },
        recipients: {
          orderBy: { sentAt: "desc" },
          take: 500,
        },
      },
    });

    if (!campaign) return NextResponse.json({ error: "Not found" }, { status: 404 });

    // Count all accepted SIDs, independent of the paginated recipient list.
    const texts = await prisma.$queryRaw<Array<{ body: string | null; n: bigint }>>`
      SELECT m.body, COUNT(*) AS n FROM (
        SELECT DISTINCT "twilioMessageSid" FROM "CampaignRecipient"
        WHERE "campaignId" = ${id} AND "twilioMessageSid" IS NOT NULL
      ) r LEFT JOIN "Message" m ON m."twilioMessageSid" = r."twilioMessageSid"
      GROUP BY m.body
    `;
    let segments = 0, accepted = 0, missing = 0;
    for (const row of texts) {
      accepted += Number(row.n);
      if (!row.body) missing += Number(row.n);
      else segments += Number(row.n) * smsUnits(row.body).segments;
    }
    const smsSpend = { accepted, missing, segments, estimate: smsCost(segments) };

    let flowMetrics = null;
    let performance = null;
    try {
      const { getCampaignFlowMetrics } = await import("@/lib/marketing/flow-engine");
      flowMetrics = await getCampaignFlowMetrics(id);
    } catch {
      flowMetrics = null;
    }
    try {
      const { getCampaignPerformance } = await import("@/lib/marketing/campaign-performance");
      performance = await getCampaignPerformance(id);
    } catch {
      performance = null;
    }

    return NextResponse.json({
      ...campaign,
      audienceFilters: campaign.audienceFilters,
      dripSettings: campaign.dripSettings,
      scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
      sentAt: campaign.sentAt?.toISOString() ?? null,
      createdAt: campaign.createdAt.toISOString(),
      updatedAt: campaign.updatedAt.toISOString(),
      flowMetrics,
      performance,
      smsSpend,
      recipients: campaign.recipients.map((r) => ({
        ...r,
        sentAt: r.sentAt?.toISOString() ?? null,
        deliveredAt: r.deliveredAt?.toISOString() ?? null,
        openedAt: r.openedAt?.toISOString() ?? null,
        clickedAt: r.clickedAt?.toISOString() ?? null,
      })),
      enrollments: campaign.enrollments.map((e) => ({
        ...e,
        nextSendAt: e.nextSendAt ? e.nextSendAt.toISOString() : null,
      })),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not load campaign" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const { id } = await params;
    const body = await request.json();

    const existing = await prisma.campaign.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    if ((body.bodyText !== undefined || body.channel !== undefined) && (body.channel ?? existing.channel) === "SMS") {
      const company = await prisma.company.findUniqueOrThrow({ where: { id: user.companyId }, select: { name: true } });
      if (overBudget(company.name, String(body.bodyText ?? existing.bodyText))) {
        return NextResponse.json({ error: limitMessage }, { status: 400 });
      }
    }

    if (body.status === "ARCHIVED") {
      const archived = await archiveCampaign(user.companyId, id);
      return NextResponse.json(archived);
    }
    if (body.status === "DRAFT" && existing.status === CampaignStatus.ARCHIVED) {
      const restored = await unarchiveCampaign(user.companyId, id);
      return NextResponse.json(restored);
    }

    if (!isCampaignEditable(existing.status)) {
      try {
        assertCampaignEditable(existing.status);
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Campaign is closed" },
          { status: 409 }
        );
      }
    }

    const lockedList = (existing.audienceFilters as { requiredContactListId?: string } | null)?.requiredContactListId;
    if (lockedList && (body.audienceFilters !== undefined ||
        (body.listId !== undefined && body.listId !== lockedList) || (body.type && body.type !== "BLAST"))) {
      return NextResponse.json({error:"Create a new draft to change this audience"},{status:409});
    }
    const audienceFiltersChanged =
      body.audienceFilters !== undefined &&
      JSON.stringify(existing.audienceFilters ?? null) !==
        JSON.stringify(body.audienceFilters ?? null);

    if (body.listId != null && (typeof body.listId !== "string" || !await prisma.contactList.findFirst({
      where: { id: body.listId, companyId: user.companyId }, select: {id:true},
    }))) return NextResponse.json({error:"Unknown contact list"},{status:400});
    if (body.revision) {
      const owner = await prisma.company.findUniqueOrThrow({ where:{id:user.companyId}, select:{name:true} });
      const invalid = validateRevision(body.revision, owner.name, existing.channel);
      if (invalid) return NextResponse.json({error:invalid},{status:400});
    }
    const data: Record<string, unknown> = {};
    if (body.name !== undefined) data.name = String(body.name);
    if (body.type !== undefined && existing.status === CampaignStatus.DRAFT) {
      if (body.type !== CampaignType.BLAST) data.type = body.type;
    }
    if (body.channel !== undefined && existing.status === CampaignStatus.DRAFT) {
      data.channel = body.channel;
    }
    if (body.subject !== undefined) data.subject = body.subject;
    if (body.bodyText !== undefined) data.bodyText = String(body.bodyText);
    if (body.bodyHtml !== undefined) data.bodyHtml = body.bodyHtml;
    if (body.listId !== undefined) data.listId = body.listId;
    if (body.audienceFilters !== undefined) data.audienceFilters = body.audienceFilters;
    if (body.aiPrompt !== undefined) data.aiPrompt = body.aiPrompt;
    if (body.dripSettings !== undefined) {
      data.dripSettings = withSanitizedCampaignSenderName(body.dripSettings);
    }
    if (body.scheduledAt !== undefined) {
      data.scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    }

    const campaign = await prisma.$transaction(async tx => {
      const row = await tx.campaign.update({
        where: { id, companyId: user.companyId, status: existing.status, updatedAt: existing.updatedAt },
        data,
        include: { steps: { orderBy: { sortOrder: "asc" } } },
      });
      if (!body.revision) return row;
      const nodes = await saveRevision(tx, row.id, body.revision, row.channel);
      return { ...row, nodes, revisionSaved: true };
    });

    let audienceReconciliation = null;
    if (
      audienceFiltersChanged &&
      existing.status === CampaignStatus.ACTIVE &&
      existing.type === CampaignType.DRIP
    ) {
      const { reconcileActiveCampaignAudience } = await import(
        "@/lib/marketing/campaign-audience-reconciliation"
      );
      audienceReconciliation = await reconcileActiveCampaignAudience(id);
    }

    return NextResponse.json({ ...campaign, audienceReconciliation });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json(
      { error: "Could not confirm the campaign update. Reload to check the saved version." },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const { id } = await params;

    const existing = await prisma.campaign.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await prisma.campaign.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not delete campaign" },
      { status: 500 }
    );
  }
}
