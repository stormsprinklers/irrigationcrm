import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { refreshCompetitorReviews } from "@/lib/marketing/competitor-audit";

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser(request);
    const { id } = await context.params;
    const body = await request.json();
    const auditId = String(body.auditId ?? "");
    if (!auditId) return badRequestResponse("auditId is required");
    return NextResponse.json(await refreshCompetitorReviews(user.companyId, id, auditId));
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
