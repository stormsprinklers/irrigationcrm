import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { simulateIncrementalCoverage } from "@/lib/marketing/competitor-geo";
import {
  COMPETITOR_GRID_SPACING_MILES,
  distanceRankingCurve,
  previewTerritoryGrid,
} from "@/lib/marketing/competitor-grid";

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json();
    const proposed = readLocation(body);
    if (!proposed) {
      return badRequestResponse("Proposed latitude and longitude are required");
    }
    const currentLocations = Array.isArray(body.currentLocations)
      ? body.currentLocations.map(readLocation).filter((location: ReturnType<typeof readLocation>) => location !== null)
      : [];
    const [territory, curve] = await Promise.all([
      previewTerritoryGrid(user.companyId),
      distanceRankingCurve(user.companyId),
    ]);
    if (!territory.points.length) return badRequestResponse("Add tracked SEO cities or service-area ZIPs first");
    return NextResponse.json(
      simulateIncrementalCoverage({
        grid: territory.points,
        currentLocations,
        proposedLocation: proposed,
        curve,
        spacingMiles: COMPETITOR_GRID_SPACING_MILES,
      })
    );
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Unable to estimate GBP coverage", error);
    return NextResponse.json({ error: "Unable to estimate GBP coverage" }, { status: 500 });
  }
}

function readLocation(value: unknown) {
  if (!value || typeof value !== "object" || !("latitude" in value) || !("longitude" in value)) return null;
  const coordinate = (raw: unknown) =>
    typeof raw === "number" || (typeof raw === "string" && raw.trim()) ? Number(raw) : NaN;
  const latitude = coordinate(value.latitude);
  const longitude = coordinate(value.longitude);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}
