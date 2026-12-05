import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { dataForSeoConfigured } from "@/lib/dataforseo/client";
import { distanceRankingCurve, previewTerritoryGrid } from "@/lib/marketing/competitor-grid";
import { businessHours, normalizeOrganicResult } from "@/lib/marketing/competitor-source-data";
import { prisma } from "@/lib/prisma";

function normalizeDomain(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./i, "");
  } catch {
    return null;
  }
}

function normalizeWebsiteUrl(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return ["http:", "https:"].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function optionalCoordinate(value: unknown) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET() {
  try {
    const user = await requireSessionUser();
    const [competitors, savedGridPoints, territory, curve, recentRuns] = await Promise.all([
      prisma.competitorBrand.findMany({
        where: { companyId: user.companyId, isActive: true },
        include: {
          profiles: {
            include: {
              snapshots: { orderBy: { capturedAt: "desc" }, take: 1 },
              services: { orderBy: { capturedAt: "desc" }, take: 30 },
            },
            orderBy: { isPrimary: "desc" },
          },
          auditSnapshots: { orderBy: { capturedAt: "desc" }, take: 1 },
          backlinkSnapshots: { orderBy: { capturedAt: "desc" }, take: 1 },
        },
        orderBy: { createdAt: "asc" },
      }),
      prisma.competitorGeoSearchPoint.findMany({
        where: { companyId: user.companyId, active: true },
        select: { spacingMiles: true, territorySource: true },
      }),
      previewTerritoryGrid(user.companyId),
      distanceRankingCurve(user.companyId),
      prisma.competitorLocalSearchRun.findMany({
        where: { companyId: user.companyId },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
    ]);
    return NextResponse.json({
      configured: dataForSeoConfigured(),
      competitors: competitors.map((competitor) => ({
        ...competitor,
        profiles: competitor.profiles.map((profile) => ({
          ...profile,
          snapshots: profile.snapshots.map((snapshot) => ({
            ...snapshot,
            workHours: snapshot.workHours ?? businessHours(snapshot.rawJson),
          })),
        })),
        auditSnapshots: competitor.auditSnapshots.map((audit) => {
          const organicJson = normalizeOrganicResult(audit.organicJson);
          const metrics = audit.reviewMetrics;
          if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return { ...audit, organicJson };
          const { reviewDetails: _reviewDetails, ...reviewMetrics } = metrics;
          return { ...audit, organicJson, reviewMetrics };
        }),
      })),
      curve,
      recentRuns,
      grid: {
        savedPointCount: savedGridPoints.length,
        selectionMode: savedGridPoints.some(
          (point) => point.territorySource === "MANUAL_MAP_SELECTION"
        )
          ? "MANUAL"
          : "AUTOMATIC",
        previewPointCount: territory.pointCount,
        trackedCities: territory.trackedCities,
        serviceAreaZips: territory.serviceAreaZips,
        resolvedZips: territory.resolvedZips,
        territorySource: territory.territorySource,
        spacingMiles: territory.spacingMiles,
        needsRegeneration:
          savedGridPoints.length !== territory.pointCount ||
          savedGridPoints.some(
            (point) =>
              point.spacingMiles !== territory.spacingMiles ||
              !point.territorySource.endsWith("_2_MILE")
          ),
        capped: territory.capped,
      },
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    const body = await request.json();
    const name = String(body.name ?? "").trim();
    if (!name) return badRequestResponse("Competitor name is required");
    const rawWebsiteUrl = String(body.websiteUrl ?? "").trim();
    const websiteUrl = normalizeWebsiteUrl(rawWebsiteUrl);
    if (rawWebsiteUrl && !websiteUrl) return badRequestResponse("Website URL must use http or https");
    const latitude = optionalCoordinate(body.latitude);
    const longitude = optionalCoordinate(body.longitude);
    const competitor = await prisma.competitorBrand.create({
      data: {
        companyId: user.companyId,
        name,
        websiteUrl,
        domain: normalizeDomain(body.domain ?? websiteUrl),
        profiles:
          body.placeId || body.cid || latitude !== null || longitude !== null
            ? {
                create: {
                  title: name,
                  placeId: String(body.placeId ?? "").trim() || null,
                  cid: String(body.cid ?? "").trim() || null,
                  latitude,
                  longitude,
                  websiteUrl,
                  domain: normalizeDomain(body.domain ?? websiteUrl),
                },
              }
            : undefined,
      },
      include: { profiles: true },
    });
    return NextResponse.json({ competitor }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && /unique/i.test(error.message)) {
      return badRequestResponse("That competitor is already being tracked");
    }
    return unauthorizedResponse();
  }
}
