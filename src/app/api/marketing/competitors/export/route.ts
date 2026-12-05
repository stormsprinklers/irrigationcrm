import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { buildCompetitorCsv } from "@/lib/marketing/competitor-csv";
import { previewTerritoryGrid } from "@/lib/marketing/competitor-grid";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const [competitors, points, territory, runs, rankings] = await Promise.all([
      prisma.competitorBrand.findMany({
        where: { companyId: user.companyId, isActive: true },
        include: {
          profiles: {
            orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
            include: {
              snapshots: { orderBy: { capturedAt: "desc" } },
              services: { orderBy: { name: "asc" } },
              reviews: { orderBy: { publishedAt: "desc" } },
            },
          },
          auditSnapshots: { orderBy: { capturedAt: "desc" } },
          backlinkSnapshots: { orderBy: { capturedAt: "desc" } },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.competitorGeoSearchPoint.findMany({
        where: { companyId: user.companyId, OR: [{ active: true }, { rankings: { some: {} } }] },
        orderBy: { id: "asc" },
      }),
      previewTerritoryGrid(user.companyId),
      prisma.competitorLocalSearchRun.findMany({
        where: { companyId: user.companyId },
        orderBy: { createdAt: "desc" },
      }),
      prisma.competitorLocalRanking.findMany({
        where: { run: { companyId: user.companyId }, point: { companyId: user.companyId } },
        include: {
          run: { select: { id: true, keyword: true, surface: true } },
          point: { select: { id: true, latitude: true, longitude: true } },
        },
        orderBy: [{ runId: "asc" }, { pointId: "asc" }, { rankAbsolute: "asc" }],
      }),
    ]);
    const date = new Date().toISOString().slice(0, 10);
    const auditRecords = competitors.map(({ companyId: _companyId, ...record }) => record);
    const measuredPointIds = new Set(rankings.map((ranking) => ranking.pointId));
    const coordinateKey = (point: { latitude: number; longitude: number }) => `${point.latitude.toFixed(5)},${point.longitude.toFixed(5)}`;
    const savedCoordinates = new Set(points.filter((point) => point.active).map(coordinateKey));
    const geoPoints = [
      ...points.map(({ companyId: _companyId, ...point }) => ({ ...point, hasRecordedRankings: measuredPointIds.has(point.id) })),
      ...territory.points.filter((point) => !savedCoordinates.has(coordinateKey(point))).map((point) => ({
        ...point,
        id: `preview:${coordinateKey(point)}`,
        active: false,
        territorySource: "UNSAVED_TERRITORY_PREVIEW",
        spacingMiles: territory.spacingMiles,
        hasRecordedRankings: false,
      })),
    ];
    return new NextResponse(buildCompetitorCsv(auditRecords, {
      points: geoPoints,
      runs: runs.map(({ companyId: _companyId, ...run }) => run),
      rankings,
    }), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="competitor-analysis-${date}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Unable to export competitor audits", error);
    return NextResponse.json({ error: "Unable to export competitor audits" }, { status: 500 });
  }
}
