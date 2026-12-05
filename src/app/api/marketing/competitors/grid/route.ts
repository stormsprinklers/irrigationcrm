import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import {
  ensureTerritoryGrid,
  previewTerritoryGrid,
  saveSelectedGridPoints,
} from "@/lib/marketing/competitor-grid";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const [preview, savedPoints] = await Promise.all([
      previewTerritoryGrid(user.companyId),
      prisma.competitorGeoSearchPoint.findMany({
        where: { companyId: user.companyId, active: true },
        select: { id: true, latitude: true, longitude: true, territorySource: true },
        orderBy: { id: "asc" },
      }),
    ]);
    return NextResponse.json({
      pointCount: preview.pointCount,
      points: preview.points,
      trackedCities: preview.trackedCities,
      serviceAreaZips: preview.serviceAreaZips,
      resolvedZips: preview.resolvedZips,
      territorySource: preview.territorySource,
      spacingMiles: preview.spacingMiles,
      capped: preview.capped,
      savedPoints,
      selectionMode: savedPoints.some((point) => point.territorySource === "MANUAL_MAP_SELECTION")
        ? "MANUAL"
        : "AUTOMATIC",
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json().catch(() => ({}));
    if (Array.isArray(body.points)) {
      return NextResponse.json(await saveSelectedGridPoints(user.companyId, body.points));
    }
    return NextResponse.json(await ensureTerritoryGrid(user.companyId));
  } catch (error) {
    if (error instanceof Error && error.message !== "Unauthorized") {
      return badRequestResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
