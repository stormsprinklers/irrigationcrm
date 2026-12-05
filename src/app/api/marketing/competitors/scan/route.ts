import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { scanGridBatch } from "@/lib/marketing/competitor-grid";

export const maxDuration = 300;

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json();
    const keyword = String(body.keyword ?? "").trim();
    const surface = body.surface === "ORGANIC" ? "ORGANIC" : "MAPS";
    if (!keyword) return badRequestResponse("keyword is required");
    const result = await scanGridBatch({
      companyId: user.companyId,
      keyword,
      surface,
      offset: Number(body.offset) || 0,
      limit: Number(body.limit) || 20,
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
