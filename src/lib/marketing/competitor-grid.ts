import { Prisma } from "@prisma/client";
import { fetchMapsSerp, fetchOrganicSerp, responseCost, resultItems } from "@/lib/dataforseo/client";
import { normalizeOrganicResult, sourceObject } from "@/lib/marketing/competitor-source-data";
import {
  generateTerritoryGrid,
  haversineMiles,
  topThreeProbabilityByDistance,
  type GeoPoint,
} from "@/lib/marketing/competitor-geo";
import { UTAH_SERP_LOCATIONS } from "@/lib/local-seo/utah-locations";
import { prisma } from "@/lib/prisma";

type JsonObject = Record<string, unknown>;
export const COMPETITOR_GRID_SPACING_MILES = 2;
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const numberValue = (value: unknown) => {
  if (value == null || value === "" || typeof value === "boolean") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const stringValue = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const objectValue = (value: unknown): JsonObject | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : null;

export async function territorySourcePoints(companyId: string) {
  const [cities, serviceAreas] = await Promise.all([
    prisma.localSeoTargetCity.findMany({
      where: { companyId },
      select: { name: true, latitude: true, longitude: true },
    }),
    prisma.serviceArea.findMany({
      where: { companyId },
      include: { zips: { select: { zipCode: true } } },
    }),
  ]);
  const zipCodes = new Set(serviceAreas.flatMap((area) => area.zips.map((zip) => zip.zipCode)));
  const postalPoints = UTAH_SERP_LOCATIONS.filter(
    (location) => location.target_type === "Postal Code" && zipCodes.has(location.name)
  ).map((location) => ({
    latitude: location.gps[1],
    longitude: location.gps[0],
    label: `ZIP ${location.name}`,
  }));
  const cityPoints = cities.map((city) => ({
    latitude: city.latitude,
    longitude: city.longitude,
    label: city.name,
  }));
  return {
    points: postalPoints.length ? [...postalPoints, ...cityPoints] : cityPoints,
    trackedCities: cityPoints.length,
    serviceAreaZips: zipCodes.size,
    resolvedZips: postalPoints.length,
    territorySource: postalPoints.length ? "SERVICE_AREA_ZIPS_AND_TRACKED_CITIES" : "TRACKED_CITIES",
  };
}

export async function previewTerritoryGrid(companyId: string) {
  const source = await territorySourcePoints(companyId);
  const grid = generateTerritoryGrid(source.points, COMPETITOR_GRID_SPACING_MILES, 2500);
  return {
    ...source,
    points: grid,
    pointCount: grid.length,
    spacingMiles: COMPETITOR_GRID_SPACING_MILES,
    capped: grid.length === 2500,
  };
}

export async function ensureTerritoryGrid(companyId: string) {
  const preview = await previewTerritoryGrid(companyId);
  if (!preview.points.length) throw new Error("Add tracked SEO cities or service-area ZIPs first");
  const existing = await prisma.competitorGeoSearchPoint.findMany({
    where: { companyId, active: true },
    select: { id: true, spacingMiles: true, territorySource: true },
  });
  const territorySource = `${preview.territorySource}_2_MILE`;
  const alreadyCurrent =
    existing.length === preview.points.length &&
    existing.every(
      (point) =>
        point.spacingMiles === COMPETITOR_GRID_SPACING_MILES &&
        point.territorySource === territorySource
    );
  if (alreadyCurrent) {
    return { created: 0, retired: 0, pointCount: existing.length, spacingMiles: 2 };
  }
  await prisma.$transaction(async (tx) => {
    await tx.competitorGeoSearchPoint.updateMany({
      where: { companyId, active: true },
      data: { active: false },
    });
    await tx.competitorGeoSearchPoint.createMany({
      data: preview.points.map((point) => ({
        companyId,
        latitude: point.latitude,
        longitude: point.longitude,
        spacingMiles: COMPETITOR_GRID_SPACING_MILES,
        active: true,
        territorySource,
      })),
    });
  });
  return {
    created: preview.points.length,
    retired: existing.length,
    pointCount: preview.points.length,
    spacingMiles: 2,
  };
}

export async function saveSelectedGridPoints(companyId: string, points: GeoPoint[]) {
  const selected = points
    .map((point) => ({ latitude: Number(point.latitude), longitude: Number(point.longitude) }))
    .filter(
      (point, index, rows) =>
        Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude) &&
        point.latitude >= -90 &&
        point.latitude <= 90 &&
        point.longitude >= -180 &&
        point.longitude <= 180 &&
        rows.findIndex(
          (candidate) =>
            candidate.latitude.toFixed(5) === point.latitude.toFixed(5) &&
            candidate.longitude.toFixed(5) === point.longitude.toFixed(5)
        ) === index
    );
  if (!selected.length) throw new Error("Select at least one map point before saving");
  if (selected.length > 2500) throw new Error("Select no more than 2,500 map points");

  const existing = await prisma.competitorGeoSearchPoint.count({
    where: { companyId, active: true },
  });
  await prisma.$transaction(async (tx) => {
    await tx.competitorGeoSearchPoint.updateMany({
      where: { companyId, active: true },
      data: { active: false },
    });
    await tx.competitorGeoSearchPoint.createMany({
      data: selected.map((point) => ({
        companyId,
        ...point,
        spacingMiles: COMPETITOR_GRID_SPACING_MILES,
        territorySource: "MANUAL_MAP_SELECTION",
      })),
    });
  });
  return {
    created: selected.length,
    retired: existing,
    pointCount: selected.length,
    spacingMiles: COMPETITOR_GRID_SPACING_MILES,
    selectionMode: "MANUAL",
  };
}

function flattenOrganicItems(items: JsonObject[]) {
  const flattened: JsonObject[] = [];
  for (const item of items) {
    if (item.type === "local_pack" && Array.isArray(item.items)) {
      flattened.push(
        ...item.items.filter((child): child is JsonObject => Boolean(child && typeof child === "object"))
      );
    } else if (item.type === "organic") {
      flattened.push(item);
    }
  }
  return flattened;
}

function normalizedHost(value: unknown) {
  const raw = stringValue(value);
  if (!raw) return null;
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./i, "");
  } catch {
    return raw.replace(/^www\./i, "").split("/")[0];
  }
}

export async function scanGridBatch(input: {
  companyId: string;
  keyword: string;
  surface: "MAPS" | "ORGANIC";
  offset?: number;
  limit?: number;
}) {
  const savedPointCount = await prisma.competitorGeoSearchPoint.count({
    where: { companyId: input.companyId, active: true },
  });
  if (!savedPointCount) await ensureTerritoryGrid(input.companyId);
  const limit = Math.max(1, Math.min(20, Math.floor(input.limit ?? 20)));
  const offset = Math.max(0, input.offset ?? 0);
  const [points, totalPoints, competitors] = await Promise.all([
    prisma.competitorGeoSearchPoint.findMany({
      where: { companyId: input.companyId, active: true },
      orderBy: { id: "asc" },
      skip: offset,
      take: limit,
    }),
    prisma.competitorGeoSearchPoint.count({
      where: { companyId: input.companyId, active: true },
    }),
    prisma.competitorBrand.findMany({
      where: { companyId: input.companyId, isActive: true },
      include: { profiles: true },
    }),
  ]);
  if (!points.length) throw new Error("No unscanned grid points are available in this batch");
  const run = await prisma.competitorLocalSearchRun.create({
    data: {
      companyId: input.companyId,
      keyword: input.keyword,
      surface: input.surface,
      pointCount: points.length,
      status: "RUNNING",
    },
  });
  let totalCost = 0;
  let failures = 0;
  const failureReasons = new Set<string>();

  const processPoint = async (point: (typeof points)[number]) => {
    try {
      const response =
        input.surface === "MAPS"
          ? await fetchMapsSerp({
              keyword: input.keyword,
              latitude: point.latitude,
              longitude: point.longitude,
              depth: 20,
            })
          : await fetchOrganicSerp({
              keyword: input.keyword,
              latitude: point.latitude,
              longitude: point.longitude,
              depth: 20,
              resolveRedirects: true,
              timeoutMs: 60_000,
            });
      totalCost += responseCost(response);
      const rawItems = resultItems(response);
      const items = input.surface === "ORGANIC"
        ? flattenOrganicItems(rawItems.map((item) => sourceObject(normalizeOrganicResult(item))))
        : rawItems;
      if (!items.length) return;
      await prisma.competitorLocalRanking.createMany({
        data: items.map((item, index) => {
          const placeId = stringValue(item.place_id);
          const cid = stringValue(item.cid);
          const host = normalizedHost(item.domain ?? item.url);
          const title = stringValue(item.title) ?? "Unknown result";
          const competitor = competitors.find(
            (entry) =>
              entry.profiles.some(
                (profile) =>
                  (placeId && profile.placeId === placeId) || (cid && profile.cid === cid)
              ) ||
              (host && entry.domain === host) ||
              entry.name.toLowerCase() === title.toLowerCase()
          );
          const rating = objectValue(item.rating);
          return {
            runId: run.id,
            pointId: point.id,
            competitorId: competitor?.id ?? null,
            businessName: title,
            placeId,
            cid,
            rankGroup: numberValue(item.rank_group ?? item.rank) ?? index + 1,
            rankAbsolute: numberValue(item.rank_absolute ?? item.rank) ?? index + 1,
            isPaid: Boolean(item.is_paid || item.type === "paid"),
            businessLatitude: numberValue(item.latitude),
            businessLongitude: numberValue(item.longitude),
            businessStatus: stringValue(item.business_status),
            rating: numberValue(rating?.value ?? item.rating),
            reviewCount: numberValue(rating?.votes_count ?? item.reviews_count),
            localJustifications: item.local_justifications
              ? json(item.local_justifications)
              : Prisma.JsonNull,
            rawJson: json(item),
          };
        }),
      });
    } catch (error) {
      failures += 1;
      if (error instanceof Error) failureReasons.add(error.message);
    }
  };

  for (let index = 0; index < points.length; index += 5) {
    await Promise.all(points.slice(index, index + 5).map(processPoint));
  }
  await prisma.competitorLocalSearchRun.update({
    where: { id: run.id },
    data: {
      status: failures === points.length ? "FAILED" : failures ? "PARTIAL" : "COMPLETE",
      completedAt: new Date(),
      costUsd: totalCost,
      errorMessage: failures ? [`${failures} of ${points.length} searches failed`, ...failureReasons].join(". ") : null,
    },
  });
  return {
    runId: run.id,
    offset,
    processed: points.length,
    failures,
    totalPoints,
    nextOffset: offset + points.length < totalPoints ? offset + points.length : null,
    costUsd: totalCost,
  };
}

export async function distanceRankingCurve(companyId: string) {
  const rankings = await prisma.competitorLocalRanking.findMany({
    where: {
      competitor: { companyId },
      run: { companyId, surface: "MAPS" },
      isPaid: false,
      rankGroup: { gt: 0 },
    },
    select: {
      rankGroup: true,
      placeId: true,
      cid: true,
      businessLatitude: true,
      businessLongitude: true,
      point: { select: { latitude: true, longitude: true } },
      competitor: {
        select: {
          profiles: {
            select: { placeId: true, cid: true, latitude: true, longitude: true },
          },
        },
      },
    },
  });
  const observations = rankings.flatMap((ranking) => {
    const profiles = ranking.competitor?.profiles ?? [];
    const location = profiles.find((profile) =>
      (ranking.placeId && profile.placeId === ranking.placeId) ||
      (ranking.cid && profile.cid === ranking.cid)
    ) ?? (profiles.length === 1 ? profiles[0] : undefined);
    const hasListingCoordinates = ranking.businessLatitude != null && ranking.businessLongitude != null &&
      (ranking.businessLatitude !== 0 || ranking.businessLongitude !== 0);
    const latitude = hasListingCoordinates ? ranking.businessLatitude : location?.latitude;
    const longitude = hasListingCoordinates ? ranking.businessLongitude : location?.longitude;
    if (latitude == null || longitude == null || (latitude === 0 && longitude === 0)) return [];
    return [
      {
        distanceMiles: haversineMiles(ranking.point, { latitude, longitude }),
        rank: ranking.rankGroup,
      },
    ];
  });
  return topThreeProbabilityByDistance(observations);
}
