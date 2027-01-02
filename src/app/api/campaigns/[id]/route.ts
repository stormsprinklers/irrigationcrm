import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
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
        recipients: {
          orderBy: { sentAt: "desc" },
          take: 500,
        },
      },
    });

    if (!campaign) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json({
      ...campaign,
      scheduledAt: campaign.scheduledAt?.toISOString() ?? null,
      sentAt: campaign.sentAt?.toISOString() ?? null,
      createdAt: campaign.createdAt.toISOString(),
      updatedAt: campaign.updatedAt.toISOString(),
      recipients: campaign.recipients.map((r) => ({
        ...r,
        sentAt: r.sentAt?.toISOString() ?? null,
      })),
    });
  } catch {
    return unauthorizedResponse();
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

    const lockedList = (existing.audienceFilters as { requiredContactListId?: string } | null)?.requiredContactListId;
    if (lockedList && (body.audienceFilters !== undefined || body.listId !== undefined)) {
      return NextResponse.json({ error: "Create a new draft to change this audience" }, { status: 409 });
    }
    if (body.listId != null && (typeof body.listId !== "string" || !await prisma.contactList.findFirst({
      where: { id: body.listId, companyId: user.companyId }, select: { id: true },
    }))) return NextResponse.json({ error: "Unknown contact list" }, { status: 400 });
    const data: Record<string, unknown> = {};
    if (body.name !== undefined) data.name = String(body.name);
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

    const campaign = await prisma.campaign.update({
      where: { id },
      data,
    });

    return NextResponse.json(campaign);
  } catch {
    return unauthorizedResponse();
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
  } catch {
    return unauthorizedResponse();
  }
}
