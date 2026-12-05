import { Prisma } from "@prisma/client";
import {
  DataForSeoError,
  dataForSeoConfigured,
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
import { haversineMiles } from "@/lib/marketing/competitor-geo";
import { territorySourcePoints } from "@/lib/marketing/competitor-grid";
import { businessLocationKeys, findCompetitorLocations } from "@/lib/marketing/competitor-matching";
import { businessHours, normalizeOrganicResult } from "@/lib/marketing/competitor-source-data";
import { crawlCompetitorWebsite } from "@/lib/marketing/competitor-website";
import { prisma } from "@/lib/prisma";

type JsonObject = Record<string, unknown>;

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
const numberValue = (value: unknown) => {
  if (value == null || value === "" || typeof value === "boolean") return null;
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
      const price = objectValue(item.price);
      rows.push({
        name,
        category,
        description: stringValue(item.snippet ?? item.description),
        price: stringValue(price?.displayed_price ?? item.price) ??
          (price?.current == null ? null : `${price.current} ${stringValue(price.currency) ?? ""}`.trim()),
      });
    }
  }
  return rows;
}

function websiteStructure(snapshot: Awaited<ReturnType<typeof crawlCompetitorWebsite>>) {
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
    inventorySource: snapshot.inventorySource,
    pageAnalysis: snapshot.pageAnalysis,
    websiteServices: snapshot.websiteServices,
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

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

function spreadSearchPoints(points: BusinessSearchPoint[]) {
  const selected = points.slice(0, 1);
  while (selected.length && selected.length < 4) {
    const candidates = points.map((point) => ({
      point,
      distance: Math.min(...selected.map((center) => haversineMiles(center, point))),
    })).sort((a, b) => b.distance - a.distance);
    if (candidates[0].distance < 8) break;
    selected.push(candidates[0].point);
  }
  return selected;
}

async function resolveCompetitorBusinesses(input: {
  name: string;
  domain: string | null;
  profiles: Array<{ id: string; placeId: string | null; cid: string | null }>;
  excludedKeys: Set<string>;
  searchPoints: BusinessSearchPoint[];
  locationName: string;
}) {
  const discoveries = await Promise.allSettled(spreadSearchPoints(input.searchPoints).map((point) =>
    fetchMapsSerp({ ...point, keyword: input.name, zoom: 11, depth: 20, searchPlaces: true, searchThisArea: false })
  ));
  const responses = discoveries.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  const failures = discoveries.flatMap((result) => result.status === "rejected" ? [`Maps discovery: ${errorText(result.reason)}`] : []);
  const matches = findCompetitorLocations(responses.flatMap(resultItems), input)
    .filter((item) => !businessLocationKeys(item).some((key) => input.excludedKeys.has(key)));
  const targets = input.profiles.filter((profile) => businessLocationKeys(profile).length).map((profile) => ({
    ...profile,
    fallback: matches.find((item) => businessLocationKeys(item).some((key) => businessLocationKeys(profile).includes(key))),
  }));
  for (const match of matches) {
    if (targets.some((target) => businessLocationKeys(target).some((key) => businessLocationKeys(match).includes(key)))) continue;
    const placeholder = input.profiles.find((profile) => !businessLocationKeys(profile).length &&
      !targets.some((target) => target.id === profile.id));
    targets.push({ id: placeholder?.id ?? "", placeId: stringValue(match.place_id), cid: stringValue(match.cid), fallback: match });
  }

  const resolutions: Array<{ business: JsonObject; existingProfileId: string | null }> = [];
  let costUsd = responses.reduce((sum, response) => sum + responseCost(response), 0);
  for (let index = 0; index < targets.length; index += 8) {
    const batch = await Promise.all(targets.slice(index, index + 8).map(async (target) => {
      try {
        const response = await fetchBusinessInfo({
          placeId: target.placeId ?? undefined,
          cid: target.cid ?? undefined,
          locationName: input.locationName,
        });
        const details = businessInfoItem(response);
        if (!details) return { business: target.fallback, cost: responseCost(response), error: "Profile details returned no result" };
        return { business: {
          ...target.fallback,
          ...Object.fromEntries(Object.entries(details).filter(([, value]) => value != null)),
        }, cost: responseCost(response) };
      } catch (error) {
        return { business: target.fallback, cost: 0, error: errorText(error) };
      }
    }));
    for (const [offset, result] of batch.entries()) {
      costUsd += result.cost;
      if (result.error) failures.push(`GBP details: ${result.error}`);
      if (result.business) resolutions.push({ business: result.business, existingProfileId: targets[index + offset].id || null });
    }
  }
  if (!resolutions.length) failures.push("No matching Google Business Profile was loaded. Add a tracked SEO city or assign a verified listing from Local competitor discovery.");
  return { resolutions, costUsd, failures };
}

export async function runCompetitorAudit(companyId: string, competitorId: string) {
  const competitor = await prisma.competitorBrand.findFirst({
    where: { id: competitorId, companyId },
    include: { profiles: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] } },
  });
  if (!competitor) throw new Error("Competitor not found");

  const profiles = competitor.profiles;
  const profile = profiles[0];
  const [cities, otherLocations] = await Promise.all([
    prisma.localSeoTargetCity.findMany({
      where: { companyId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { canonicalName: true, latitude: true, longitude: true },
    }),
    prisma.competitorGbpProfile.findMany({
      where: { competitorId: { not: competitorId }, competitor: { companyId, isActive: true } },
      select: { placeId: true, cid: true },
    }),
  ]);
  const city = cities[0];
  const areaPoints = cities.length < 2 ? (await territorySourcePoints(companyId)).points : [];
  const websiteUrl = competitor.websiteUrl ?? profile?.websiteUrl ?? null;
  const domain = competitor.domain ?? profile?.domain ?? normalizeDomain(websiteUrl);

  const searchPoints = [
    ...(profile?.latitude != null &&
    profile?.longitude != null &&
    (profile.latitude !== 0 || profile.longitude !== 0)
      ? [{ latitude: profile.latitude, longitude: profile.longitude }]
      : []),
    ...cities.map((target) => ({ latitude: target.latitude, longitude: target.longitude })),
    ...areaPoints,
  ];
  const locationName = city?.canonicalName ?? "Utah,United States";
  const businessPromise = resolveCompetitorBusinesses({
    name: competitor.name,
    domain,
    profiles,
    excludedKeys: new Set(otherLocations.flatMap(businessLocationKeys)),
    searchPoints,
    locationName,
  });
  const [businessSettled, sitemapSettled, backlinkSettled, backlinkDetailsSettled, organicSettled] =
    await Promise.allSettled([
      businessPromise,
      websiteUrl ? crawlCompetitorWebsite(websiteUrl) : businessPromise.then(({ resolutions }) =>
        crawlCompetitorWebsite(stringValue(resolutions[0]?.business.url))
      ),
      domain ? fetchBacklinkSummary(domain) : Promise.resolve(null),
      domain ? fetchBacklinkDetails(domain) : Promise.resolve(null),
      fetchOrganicSerp({ keyword: competitor.name, locationName, depth: 20, resolveRedirects: true }),
    ]);

  const businessResolutions = businessSettled.status === "fulfilled" ? businessSettled.value.resolutions : [];
  const businessResolution = (profile?.isPrimary
    ? businessResolutions.find((resolution) => resolution.existingProfileId === profile.id)
    : businessResolutions[0]) ?? null;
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
        keyword: competitor.name,
        depth: 100,
      });
    } catch (error) {
      reviewTaskError = error instanceof Error ? error.message : String(error);
    }
  }
  const reviewTaskId = reviewTaskResponse?.tasks?.[0]?.id ?? null;
  const businessCost = businessSettled.status === "fulfilled" ? businessSettled.value.costUsd : 0;
  const totalCost = [backlinkResponse, backlinkDetailsResponse, organicResponse, reviewTaskResponse]
    .filter(Boolean)
    .reduce((sum, response) => sum + responseCost(response!), businessCost);

  let reviewProfileId: string | null = null;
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
      address: stringValue(resolvedBusiness.address) ?? existingProfile?.address ?? null,
      latitude: numberValue(resolvedBusiness.latitude) ?? existingProfile?.latitude ?? null,
      longitude: numberValue(resolvedBusiness.longitude) ?? existingProfile?.longitude ?? null,
      primaryCategory:
        stringValue(objectValue(resolvedBusiness.category)?.title) ??
        stringValue(resolvedBusiness.category) ?? existingProfile?.primaryCategory ?? null,
      additionalCategories: resolvedBusiness.additional_categories
        ? json(resolvedBusiness.additional_categories)
        : undefined,
      phone: stringValue(resolvedBusiness.phone) ?? existingProfile?.phone ?? null,
      websiteUrl: stringValue(resolvedBusiness.url) ?? existingProfile?.websiteUrl ?? websiteUrl,
      domain: resolvedDomain,
    };
    const savedProfile = await prisma.$transaction(async (tx) => {
      // A concurrent audit should reuse a location discovered while this request was waiting on DataForSEO.
      await tx.$queryRaw`SELECT id FROM competitor_brands WHERE id = ${competitorId} FOR UPDATE`;
      const stored = await tx.competitorGbpProfile.findMany({
        where: { competitorId },
        select: { id: true, placeId: true, cid: true, isPrimary: true },
      });
      const identity = businessLocationKeys(data);
      const matched = stored.find((entry) => businessLocationKeys(entry).some((key) => identity.includes(key))) ??
        stored.find((entry) => entry.id === existingProfile?.id);
      const isPrimary = matched?.isPrimary || (!stored.some((entry) => entry.isPrimary) && index === 0);
      if (matched) {
        return tx.competitorGbpProfile.update({
          where: { id: matched.id },
          data: { ...data, isPrimary, placeId: data.placeId ?? matched.placeId, cid: data.cid ?? matched.cid },
        });
      }
      return tx.competitorGbpProfile.create({ data: { ...data, competitorId, isPrimary } });
    });
    if (resolution === businessResolution) reviewProfileId = savedProfile.id;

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
        workHours: businessHours(resolvedBusiness) ? json(businessHours(resolvedBusiness)) : Prisma.JsonNull,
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
    if (Array.isArray(resolvedBusiness.services)) {
      await prisma.$transaction([
        prisma.competitorGbpService.deleteMany({ where: { profileId: savedProfile.id } }),
        prisma.competitorGbpService.createMany({
          data: services.map((service) => ({ profileId: savedProfile.id, ...service })),
        }),
      ]);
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
  if (businessSettled.status === "fulfilled") failures.push(...businessSettled.value.failures);
  if (reviewTaskError) failures.push(reviewTaskError);
  return prisma.competitorAuditSnapshot.create({
    data: {
      competitorId,
      status: failures.length ? "PARTIAL" : "COMPLETE",
      websiteJson: sitemap ? json(websiteStructure(sitemap)) : Prisma.JsonNull,
      organicJson: organicResponse ? json(normalizeOrganicResult(resultItems(organicResponse))) : Prisma.JsonNull,
      reviewMetrics: reviewTaskId
        ? json({ status: "PENDING", taskId: reviewTaskId, profileId: reviewProfileId, requestedDepth: 100 })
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
  });
  const reviewState = objectValue(audit?.reviewMetrics);
  const taskId = stringValue(reviewState?.taskId);
  if (!audit || !taskId) throw new Error("No pending review task was found");
  if (reviewState?.status !== "PENDING") return { ready: true, audit };
  const complete = await collectReviewTask(audit.id, competitorId, reviewState, taskId);
  return { ready: complete, audit: await prisma.competitorAuditSnapshot.findUnique({ where: { id: audit.id } }) };
}

async function collectReviewTask(auditId: string, competitorId: string, state: JsonObject, taskId: string) {
  const where = { id: auditId, reviewMetrics: { path: ["status"], equals: "PENDING" } };
  const checked = { ...state, lastCheckedAt: new Date().toISOString() };
  let items: JsonObject[] = [];
  let partial = false;
  try {
    const response = await getReviewTask(taskId);
    const status = response.tasks?.[0]?.status_code;
    if (status !== 20000 && status !== 40106) {
      await prisma.competitorAuditSnapshot.updateMany({ where, data: { reviewMetrics: json(checked) } });
      return false;
    }
    items = resultItems(response);
    partial = status === 40106;
  } catch (error) {
    const status = error instanceof DataForSeoError ? error.status : undefined;
    if (status !== 40102) {
      const terminal = [40103, 40105, 40401, 40403].includes(status ?? 0);
      await prisma.competitorAuditSnapshot.updateMany({
        where,
        data: { reviewMetrics: json({
          ...checked,
          status: terminal ? "UNAVAILABLE" : "PENDING",
          providerStatus: status ?? null,
          providerMessage: errorText(error),
        }) },
      });
      return terminal;
    }
  }

  const profileId = stringValue(state.profileId);
  const profile = await prisma.competitorGbpProfile.findFirst({
    where: { competitorId, ...(profileId ? { id: profileId } : { isPrimary: true }) },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.competitorAuditSnapshot.updateMany({
      where,
      data: { reviewMetrics: json({
        ...calculateReviewMetrics(items),
        status: partial ? "PARTIAL" : "COMPLETE",
        taskId,
        profileId: profile?.id ?? profileId,
        requestedDepth: state.requestedDepth ?? null,
        lastCheckedAt: checked.lastCheckedAt,
        reviewDetails: items,
      }) },
    });
    if (claimed.count && profile && items.length) await tx.competitorGbpReview.createMany({
      data: items.map((item) => ({
        profileId: profile.id,
        sourceReviewId: stringValue(item.review_id ?? item.id),
        publishedAt: reviewDate(item),
        rating: reviewRating(item),
        reviewText: stringValue(item.review_text),
        ownerResponded: Boolean(item.owner_answer),
      })),
    });
  });
  return true;
}

export async function syncPendingCompetitorReviews() {
  if (!dataForSeoConfigured()) return { checked: 0, finished: 0, failed: 0 };
  const pending = await prisma.$queryRaw<Array<{ id: string; competitorId: string; reviewMetrics: JsonObject }>>`
    SELECT audit.id, audit."competitorId", audit."reviewMetrics"
    FROM competitor_audit_snapshots audit
    WHERE audit."reviewMetrics"->>'status' = 'PENDING'
      AND nullif(audit."reviewMetrics"->>'taskId', '') IS NOT NULL
    ORDER BY audit."reviewMetrics"->>'lastCheckedAt' NULLS FIRST, audit."capturedAt"
    LIMIT 24
  `;
  let finished = 0;
  let failed = 0;
  for (let index = 0; index < pending.length; index += 8) {
    const results = await Promise.allSettled(pending.slice(index, index + 8).map((audit) =>
      collectReviewTask(audit.id, audit.competitorId, audit.reviewMetrics, String(audit.reviewMetrics.taskId))
    ));
    finished += results.filter((result) => result.status === "fulfilled" && result.value).length;
    failed += results.filter((result) => result.status === "rejected").length;
  }
  return { checked: pending.length, finished, failed };
}
