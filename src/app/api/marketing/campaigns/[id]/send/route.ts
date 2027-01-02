import { canManageCampaigns } from "@/lib/marketing/access";
import { forbiddenResponse } from "@/lib/api-auth";
import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { sendCampaign } from "@/lib/marketing/send";
import { outboundCommsErrorResponse } from "@/lib/communications/outbound-guard";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function POST(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canManageCampaigns(user.role)) return forbiddenResponse();
    const { id } = await params;

    const campaign = await prisma.campaign.findFirst({
      where: { id, companyId: user.companyId },
    });
    if (!campaign) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const version = _request.headers.get("X-Campaign-Revision");
    if (version && version !== campaign.updatedAt.toISOString()) {
      return NextResponse.json({ error: "The campaign changed. Review it again before sending." }, { status: 409 });
    }
    if (campaign.type === "DRIP") {
      return NextResponse.json({ error: "Use activate for this campaign" }, { status: 400 });
    }

    if (campaign.status !== "DRAFT" && campaign.status !== "SCHEDULED") {
      return NextResponse.json({ error: "Campaign cannot be sent in its current state" }, { status: 409 });
    }
    const result = await sendCampaign(id);
    return NextResponse.json(result);
  } catch (err) {
    const commsDisabled = outboundCommsErrorResponse(err);
    if (commsDisabled) return commsDisabled;
    const message = err instanceof Error ? err.message : "Send failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
