import { NextRequest, NextResponse } from "next/server";
import { syncPendingCompetitorReviews } from "@/lib/marketing/competitor-audit";
import { authorizeCronRequest } from "@/lib/security/trusted-request";

export const maxDuration = 90;

export async function GET(request: NextRequest) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;
  try {
    return NextResponse.json(await syncPendingCompetitorReviews());
  } catch (error) {
    console.error("Competitor review synchronization failed", error);
    return NextResponse.json({ error: "Competitor review synchronization failed" }, { status: 500 });
  }
}
