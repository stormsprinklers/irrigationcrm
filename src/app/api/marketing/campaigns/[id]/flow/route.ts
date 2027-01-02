import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { overBudget, limitMessage } from "@/lib/marketing/sms-budget";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { isCampaignEditable } from "@/lib/marketing/campaign-lifecycle";
import { saveCampaignFlowNodes } from "@/lib/marketing/flow-engine";
import type { CampaignFlowNodeInput } from "@/lib/marketing/types";
import { prisma } from "@/lib/prisma";

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const { id } = await params;
    const campaign = await prisma.campaign.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!campaign) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (!isCampaignEditable(campaign.status)) {
      return NextResponse.json(
        { error: "This campaign is closed and can no longer be edited. Duplicate it to make a new one." },
        { status: 409 }
      );
    }

    const body = await request.json();
    const nodes = (body.nodes ?? []) as CampaignFlowNodeInput[];
    const company = await prisma.company.findUniqueOrThrow({ where: { id: user.companyId }, select: { name: true } });
    if (nodes.some(node => node.type === "SEND_SMS" && overBudget(company.name, String(node.config?.bodyText ?? "")))) {
      return NextResponse.json({ error: limitMessage }, { status: 400 });
    }
    const saved = await saveCampaignFlowNodes(id, nodes);
    return NextResponse.json({ nodes: saved });
  } catch {
    return unauthorizedResponse();
  }
}
