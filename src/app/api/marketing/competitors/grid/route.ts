import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { ensureTerritoryGrid, previewTerritoryGrid } from "@/lib/marketing/competitor-grid";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const preview = await previewTerritoryGrid(user.companyId);
    return NextResponse.json({
      pointCount: preview.pointCount,
      points: preview.points,
      trackedCities: preview.trackedCities,
      serviceAreaZips: preview.serviceAreaZips,
      resolvedZips: preview.resolvedZips,
      territorySource: preview.territorySource,
      spacingMiles: preview.spacingMiles,
      capped: preview.capped,
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    return NextResponse.json(await ensureTerritoryGrid(user.companyId));
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
