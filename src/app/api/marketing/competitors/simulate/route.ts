import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { simulateIncrementalCoverage } from "@/lib/marketing/competitor-geo";
import {
  COMPETITOR_GRID_SPACING_MILES,
  distanceRankingCurve,
  ensureTerritoryGrid,
  gridPoints,
} from "@/lib/marketing/competitor-grid";

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json();
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return badRequestResponse("Proposed latitude and longitude are required");
    }
    const currentLocations = Array.isArray(body.currentLocations)
      ? body.currentLocations
          .map((location: { latitude?: unknown; longitude?: unknown }) => ({
            latitude: Number(location.latitude),
            longitude: Number(location.longitude),
          }))
          .filter(
            (location: { latitude: number; longitude: number }) =>
              Number.isFinite(location.latitude) && Number.isFinite(location.longitude)
          )
      : [];
    await ensureTerritoryGrid(user.companyId);
    const [grid, curve] = await Promise.all([
      gridPoints(user.companyId),
      distanceRankingCurve(user.companyId),
    ]);
    if (!grid.length) return badRequestResponse("Generate the two-mile territory grid first");
    return NextResponse.json(
      simulateIncrementalCoverage({
        grid,
        currentLocations,
        proposedLocation: { latitude, longitude },
        curve,
        spacingMiles: COMPETITOR_GRID_SPACING_MILES,
      })
    );
  } catch {
    return unauthorizedResponse();
  }
}
