import { Prisma } from "@prisma/client";
import {
  fetchBacklinkSummary,
  fetchBacklinkDetails,
  fetchBusinessInfo,
  fetchMapsSerp,
  fetchOrganicSerp,
  firstTaskResult,
  getReviewTask,
  postReviewTask,
  responseCost,
  resultItems,
} from "@/lib/dataforseo/client";
import { rankCompetitorCandidates } from "@/lib/marketing/competitor-matching";
import { fetchSitemapPages } from "@/lib/marketing/sitemap-pages";
import { prisma } from "@/lib/prisma";

type JsonObject = Record<string, unknown>;

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const numberValue = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const stringValue = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const objectValue = (value: unknown): JsonObject | null =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : null;

function normalizeDomain(value: string | null | undefined) {
  if (!value) return null;
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.replace(
      /^www\./i,
      ""
    );
  } catch {
    return value.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] || null;
  }
}

function businessInfoItem(response: Awaited<ReturnType<typeof fetchBusinessInfo>>) {
  const items = resultItems(response);
  if (items[0]) return items[0];
  const result = firstTaskResult(response);
  return result && (stringValue(result.place_id) || stringValue(result.cid) || stringValue(result.title))
    ? result
    : null;
}

function ratingFields(item: JsonObject) {
  const rating = objectValue(item.rating);
  return {
    rating: numberValue(rating?.value ?? item.rating),
    reviewCount: numberValue(rating?.votes_count ?? item.reviews_count ?? item.review_count),
  };
}

function serviceRows(value: unknown) {
  if (!Array.isArray(value)) return [];
  const rows: Array<{ name: string; category: string | null; description: string | null; price: string | null }> = [];
  for (const entry of value) {
    if (typeof entry === "string") {
      rows.push({ name: entry, category: null, description: null, price: null });
      continue;
    }
    const group = objectValue(entry);
    if (!group) continue;
    const category = stringValue(group.category ?? group.title);
    const children = Array.isArray(group.items) ? group.items : [group];
    for (const child of children) {
      const item = objectValue(child);
      if (!item) continue;
      const name = stringValue(item.title ?? item.name ?? item.service);
      if (!name) continue;
      rows.push({
        name,
        category,
        description: stringValue(item.description),
        price: stringValue(item.price),
      });
    }
  }
  return rows;
}

function websiteStructure(snapshot: Awaited<ReturnType<typeof fetchSitemapPages>>) {
  if (!snapshot) return null;
  const sections = new Map<string, number>();
  for (const page of snapshot.pageUrls) {
    try {
      const firstSegment = new URL(page).pathname.split("/").filter(Boolean)[0] || "Home";
      sections.set(firstSegment, (sections.get(firstSegment) ?? 0) + 1);
    } catch {
      // Ignore malformed sitemap entries.
    }
  }
  return {
    sourceUrl: snapshot.sourceUrl,
    totalPages: snapshot.totalCount,
    truncated: snapshot.truncated,
    topPages: snapshot.pageUrls,
    sections: [...sections.entries()]
      .map(([name, pages]) => ({ name, pages }))
      .sort((a, b) => b.pages - a.pages),
  };
}

type BusinessSearchPoint = {
  latitude: number;
  longitude: number;
};

async function resolveCompetitorBusiness(input: {
  name: string;
  domain: string | null;
  placeId?: string | null;
  cid?: string | null;
  searchPoints: BusinessSearchPoint[];
  locationName: string;
}) {
  if (input.placeId || input.cid) {
    const detailResponse = await fetchBusinessInfo({
      placeId: input.placeId ?? undefined,
      cid: input.cid ?? undefined,
      locationName: input.locationName,
    });
    const business = businessInfoItem(detailResponse);
    if (!business) throw new Error("The saved Google Business Profile identifier returned no result");
    return {
      business,
      detailResponse,
      discoveryResponses: [] as Awaited<ReturnType<typeof fetchMapsSerp>>[],
      detailError: null as string | null,
    };
  }

  const uniquePoints = input.searchPoints
    .filter(
      (point, index, points) =>
        Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude) &&
        points.findIndex(
          (candidate) =>
            candidate.latitude.toFixed(4) === point.latitude.toFixed(4) &&
            candidate.longitude.toFixed(4) === point.longitude.toFixed(4)
        ) === index
    )
    .slice(0, 5);
  if (!uniquePoints.length) {
    throw new Error("Add at least one tracked SEO city so the GBP can be found automatically");
  }

  const discoveryResponses: Awaited<ReturnType<typeof fetchMapsSerp>>[] = [];
  let bestMatch: ReturnType<typeof rankCompetitorCandidates>[number] | undefined;
  for (const point of uniquePoints) {
    const response = await fetchMapsSerp({
      keyword: input.name,
      latitude: point.latitude,
      longitude: point.longitude,
      zoom: 11,
      depth: 20,
      searchPlaces: true,
      searchThisArea: false,
    });
    discoveryResponses.push(response);
    const match = rankCompetitorCandidates(resultItems(response), {
      name: input.name,
      domain: input.domain,
    })[0];
    if (match && (!bestMatch || match.score > bestMatch.score)) bestMatch = match;
    if (match?.domainMatch || (match?.nameSimilarity ?? 0) >= 0.88) break;
  }

  if (!bestMatch) {
    throw new Error(
      "No matching Google Business Profile was found automatically. Try the full GBP business name or use Local competitor discovery."
    );
  }

  const placeId = stringValue(bestMatch.item.place_id);
  const cid = stringValue(bestMatch.item.cid);
  try {
    const detailResponse = await fetchBusinessInfo({
      placeId: placeId ?? undefined,
      cid: cid ?? undefined,
      locationName: input.locationName,
    });
    return {
      business: businessInfoItem(detailResponse) ?? bestMatch.item,
      detailResponse,
      discoveryResponses,
      detailError: null as string | null,
    };
  } catch (error) {
    return {
      business: bestMatch.item,
      detailResponse: null,
      discoveryResponses,
      detailError: `GBP matched in Google Maps, but full profile details could not be loaded: ${
        error instanceof Error ? error.message : String(error)
      }`,
    };
  }
}

export async function runCompetitorAudit(companyId: string, competitorId: string) {
  const competitor = await prisma.competitorBrand.findFirst({
    where: { id: competitorId, companyId },
    include: { profiles: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] } },
  });
  if (!competitor) throw new Error("Competitor not found");

  const profiles = competitor.profiles;
  const profile = profiles[0];
  const cities = await prisma.localSeoTargetCity.findMany({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { canonicalName: true, latitude: true, longitude: true },
    take: 5,
  });
  const city = cities[0];
  const websiteUrl = competitor.websiteUrl ?? profile?.websiteUrl ?? null;
  const domain = competitor.domain ?? profile?.domain ?? normalizeDomain(websiteUrl);

  const searchPoints = [
    ...(profile?.latitude != null &&
    profile?.longitude != null &&
    (profile.latitude !== 0 || profile.longitude !== 0)
      ? [{ latitude: profile.latitude, longitude: profile.longitude }]
      : []),
    ...cities.map((target) => ({ latitude: target.latitude, longitude: target.longitude })),
  ];
  const businessPromise = (
    profiles.length
      ? Promise.all(
          profiles.map(async (savedProfile) => ({
            ...(await resolveCompetitorBusiness({
              name: competitor.name,
              domain,
              placeId: savedProfile.placeId,
              cid: savedProfile.cid,
              searchPoints,
              locationName: city?.canonicalName ?? "Utah,United States",
            })),
            existingProfileId: savedProfile.id,
          }))
        )
      : resolveCompetitorBusiness({
          name: competitor.name,
          domain,
          searchPoints,
          locationName: city?.canonicalName ?? "Utah,United States",
        }).then((resolution) => [{ ...resolution, existingProfileId: null }])
  );
  const [businessSettled, sitemapSettled, backlinkSettled, backlinkDetailsSettled, organicSettled] =
    await Promise.allSettled([
      businessPromise,
      fetchSitemapPages({ websiteUrl, maxUrls: 400 }),
      domain ? fetchBacklinkSummary(domain) : Promise.resolve(null),
      domain ? fetchBacklinkDetails(domain) : Promise.resolve(null),
      city
        ? fetchOrganicSerp({
            keyword: competitor.name,
            latitude: city.latitude,
            longitude: city.longitude,
            depth: 20,
          })
        : Promise.resolve(null),
    ]);

  const businessResolutions = businessSettled.status === "fulfilled" ? businessSettled.value : [];
  const businessResolution = businessResolutions[0] ?? null;
  const business = businessResolution?.business ?? null;
  const sitemap = sitemapSettled.status === "fulfilled" ? sitemapSettled.value : null;
  const backlinkResponse = backlinkSettled.status === "fulfilled" ? backlinkSettled.value : null;
  const backlinkResult = backlinkResponse ? firstTaskResult(backlinkResponse) : null;
  const backlinkDetailsResponse =
    backlinkDetailsSettled.status === "fulfilled" ? backlinkDetailsSettled.value : null;
  const backlinkDetails = backlinkDetailsResponse ? resultItems(backlinkDetailsResponse) : [];
  const organicResponse = organicSettled.status === "fulfilled" ? organicSettled.value : null;
  let reviewTaskResponse: Awaited<ReturnType<typeof postReviewTask>> | null = null;
  let reviewTaskError: string | null = null;
  if (business) {
    try {
      reviewTaskResponse = await postReviewTask({
        placeId: stringValue(business.place_id) ?? profile?.placeId ?? undefined,
        cid: stringValue(business.cid) ?? profile?.cid ?? undefined,
        depth: 100,
      });
    } catch (error) {
      reviewTaskError = error instanceof Error ? error.message : String(error);
    }
  }
  const reviewTaskId = reviewTaskResponse?.tasks?.[0]?.id ?? null;
  const businessCost = businessResolutions.length
    ? businessResolutions
        .flatMap((resolution) => [resolution.detailResponse, ...resolution.discoveryResponses])
        .filter(Boolean)
        .reduce((sum, response) => sum + responseCost(response!), 0)
    : 0;
  const totalCost = [backlinkResponse, backlinkDetailsResponse, organicResponse, reviewTaskResponse]
    .filter(Boolean)
    .reduce((sum, response) => sum + responseCost(response!), businessCost);

  for (const [index, resolution] of businessResolutions.entries()) {
    const resolvedBusiness = resolution.business;
    const existingProfile = resolution.existingProfileId
      ? profiles.find((candidate) => candidate.id === resolution.existingProfileId)
      : undefined;
    const resolvedDomain =
      normalizeDomain(stringValue(resolvedBusiness.domain)) ??
      normalizeDomain(stringValue(resolvedBusiness.url)) ??
      domain;
    const data = {
      title: stringValue(resolvedBusiness.title) ?? competitor.name,
      placeId: stringValue(resolvedBusiness.place_id) ?? existingProfile?.placeId ?? null,
      cid: stringValue(resolvedBusiness.cid) ?? existingProfile?.cid ?? null,
      address: stringValue(resolvedBusiness.address),
      latitude: numberValue(resolvedBusiness.latitude),
      longitude: numberValue(resolvedBusiness.longitude),
      primaryCategory:
        stringValue(objectValue(resolvedBusiness.category)?.title) ??
        stringValue(resolvedBusiness.category),
      additionalCategories: resolvedBusiness.additional_categories
        ? json(resolvedBusiness.additional_categories)
        : Prisma.JsonNull,
      phone: stringValue(resolvedBusiness.phone),
      websiteUrl: stringValue(resolvedBusiness.url) ?? websiteUrl,
      domain: resolvedDomain,
    };
    const savedProfile = existingProfile
      ? await prisma.competitorGbpProfile.update({ where: { id: existingProfile.id }, data })
      : await prisma.competitorGbpProfile.create({
          data: { competitorId, isPrimary: index === 0, ...data },
        });

    const ratings = ratingFields(resolvedBusiness);
    await prisma.competitorGbpProfileSnapshot.create({
      data: {
        profileId: savedProfile.id,
        ...ratings,
        ratingDistribution: resolvedBusiness.rating_distribution
          ? json(resolvedBusiness.rating_distribution)
          : Prisma.JsonNull,
        placeTopics: resolvedBusiness.place_topics
          ? json(resolvedBusiness.place_topics)
          : Prisma.JsonNull,
        workHours: resolvedBusiness.work_hours ? json(resolvedBusiness.work_hours) : Prisma.JsonNull,
        totalPhotos: numberValue(resolvedBusiness.total_photos),
        description: stringValue(resolvedBusiness.description),
        isClaimed:
          typeof resolvedBusiness.is_claimed === "boolean" ? resolvedBusiness.is_claimed : null,
        attributes: resolvedBusiness.attributes ? json(resolvedBusiness.attributes) : Prisma.JsonNull,
        localBusinessLinks: resolvedBusiness.local_business_links
          ? json(resolvedBusiness.local_business_links)
          : Prisma.JsonNull,
        rawJson: json(resolvedBusiness),
      },
    });
    const services = serviceRows(resolvedBusiness.services);
    await prisma.competitorGbpService.deleteMany({ where: { profileId: savedProfile.id } });
    if (services.length) {
      await prisma.competitorGbpService.createMany({
        data: services.map((service) => ({ profileId: savedProfile.id, ...service })),
      });
    }
  }
  if (business) {
    await prisma.competitorBrand.update({
      where: { id: competitorId },
      data: {
        websiteUrl: websiteUrl ?? stringValue(business.url),
        domain:
          normalizeDomain(stringValue(business.domain)) ??
          normalizeDomain(stringValue(business.url)) ??
          domain,
      },
    });
  }

  if (backlinkResult && domain) {
    await prisma.competitorBacklinkSnapshot.create({
      data: {
        competitorId,
        domain,
        rank: numberValue(backlinkResult.rank),
        backlinks: numberValue(backlinkResult.backlinks),
        referringDomains: numberValue(backlinkResult.referring_domains),
        referringIps: numberValue(backlinkResult.referring_ips),
        referringSubnets: numberValue(backlinkResult.referring_subnets),
        brokenBacklinks: numberValue(backlinkResult.broken_backlinks),
        brokenPages: numberValue(backlinkResult.broken_pages),
        rawJson: json({ ...backlinkResult, sampleBacklinks: backlinkDetails }),
      },
    });
  }

  const failures = [
    businessSettled,
    sitemapSettled,
    backlinkSettled,
    backlinkDetailsSettled,
    organicSettled,
  ]
    .filter((result) => result.status === "rejected")
    .map((result) => (result as PromiseRejectedResult).reason)
    .map((reason) => (reason instanceof Error ? reason.message : String(reason)));
  failures.push(
    ...businessResolutions
      .map((resolution) => resolution.detailError)
      .filter((message): message is string => Boolean(message))
  );
  if (reviewTaskError) failures.push(reviewTaskError);
  return prisma.competitorAuditSnapshot.create({
    data: {
      competitorId,
      status: failures.length ? "PARTIAL" : "COMPLETE",
      websiteJson: sitemap ? json(websiteStructure(sitemap)) : Prisma.JsonNull,
      organicJson: organicResponse ? json(resultItems(organicResponse)) : Prisma.JsonNull,
      reviewMetrics: reviewTaskId
        ? json({ status: "PENDING", taskId: reviewTaskId, requestedDepth: 100 })
        : Prisma.JsonNull,
      costUsd: totalCost,
      errorMessage: failures.length ? failures.join("; ") : null,
    },
  });
}

function reviewDate(item: JsonObject) {
  const raw = stringValue(item.timestamp ?? item.date);
  if (!raw) return null;
  const parsed = new Date(raw.replace(" ", "T").replace(" +00:00", "Z"));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function reviewRating(item: JsonObject) {
  return numberValue(objectValue(item.rating)?.value ?? item.rating);
}

export function calculateReviewMetrics(items: JsonObject[], now = new Date()) {
  const dated = items.map((item) => ({ item, date: reviewDate(item) })).filter((row) => row.date);
  const withinDays = (days: number) =>
    dated.filter((row) => now.getTime() - row.date!.getTime() <= days * 86_400_000);
  const recent = withinDays(365);
  const ratings = recent.map((row) => reviewRating(row.item)).filter((value): value is number => value !== null);
  const serviceTerms = ["sprinkler repair", "irrigation repair", "installation", "winterization"];
  const mentioning = (term: string) =>
    items.filter((item) => stringValue(item.review_text)?.toLowerCase().includes(term)).length;
  return {
    fetchedReviews: items.length,
    reviews30Days: withinDays(30).length,
    reviews90Days: withinDays(90).length,
    reviews365Days: recent.length,
    recentAverageRating: ratings.length
      ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length
      : null,
    ownerResponseRate: items.length
      ? items.filter((item) => Boolean(item.owner_answer)).length / items.length
      : null,
    serviceMentions: Object.fromEntries(
      serviceTerms.map((term) => [term, items.length ? mentioning(term) / items.length : 0])
    ),
    oldestAvailableReview: dated.length
      ? new Date(Math.min(...dated.map((row) => row.date!.getTime()))).toISOString()
      : null,
  };
}

export async function refreshCompetitorReviews(
  companyId: string,
  competitorId: string,
  auditId: string
) {
  const audit = await prisma.competitorAuditSnapshot.findFirst({
    where: { id: auditId, competitorId, competitor: { companyId } },
    include: { competitor: { include: { profiles: { where: { isPrimary: true }, take: 1 } } } },
  });
  const reviewState = objectValue(audit?.reviewMetrics);
  const taskId = stringValue(reviewState?.taskId);
  if (!audit || !taskId) throw new Error("No pending review task was found");
  const response = await getReviewTask(taskId);
  const items = resultItems(response);
  if (!items.length) return { ready: false, audit };
  const metrics = calculateReviewMetrics(items);
  const profile = audit.competitor.profiles[0];
  if (profile) {
    await prisma.competitorGbpReview.createMany({
      data: items.map((item) => ({
        profileId: profile.id,
        sourceReviewId: stringValue(item.review_id ?? item.id),
        publishedAt: reviewDate(item),
        rating: reviewRating(item),
        reviewText: stringValue(item.review_text),
        ownerResponded: Boolean(item.owner_answer),
      })),
    });
  }
  const updated = await prisma.competitorAuditSnapshot.update({
    where: { id: audit.id },
    data: { reviewMetrics: json({ ...metrics, status: "COMPLETE", taskId, reviewDetails: items }) },
  });
  return { ready: true, audit: updated };
}
