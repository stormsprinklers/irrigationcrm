import { Prisma } from "@prisma/client";
import {
  fetchBacklinkSummary,
  fetchBusinessInfo,
  fetchOrganicSerp,
  firstTaskResult,
  getReviewTask,
  postReviewTask,
  responseCost,
  resultItems,
} from "@/lib/dataforseo/client";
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
  return items[0] ?? firstTaskResult(response);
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
    topPages: snapshot.pageUrls.slice(0, 150),
    sections: [...sections.entries()]
      .map(([name, pages]) => ({ name, pages }))
      .sort((a, b) => b.pages - a.pages),
  };
}

export async function runCompetitorAudit(companyId: string, competitorId: string) {
  const competitor = await prisma.competitorBrand.findFirst({
    where: { id: competitorId, companyId },
    include: { profiles: { orderBy: { isPrimary: "desc" }, take: 1 } },
  });
  if (!competitor) throw new Error("Competitor not found");

  const profile = competitor.profiles[0];
  const city = await prisma.localSeoTargetCity.findFirst({
    where: { companyId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  const websiteUrl = competitor.websiteUrl ?? profile?.websiteUrl ?? null;
  const domain = competitor.domain ?? profile?.domain ?? normalizeDomain(websiteUrl);

  const [businessSettled, sitemapSettled, backlinkSettled, organicSettled, reviewTaskSettled] =
    await Promise.allSettled([
      fetchBusinessInfo({
        placeId: profile?.placeId ?? undefined,
        cid: profile?.cid ?? undefined,
        keyword: competitor.name,
        locationName: city?.canonicalName ?? "Utah,United States",
      }),
      fetchSitemapPages({ websiteUrl, maxUrls: 400 }),
      domain ? fetchBacklinkSummary(domain) : Promise.resolve(null),
      city
        ? fetchOrganicSerp({
            keyword: competitor.name,
            latitude: city.latitude,
            longitude: city.longitude,
            depth: 20,
          })
        : Promise.resolve(null),
      postReviewTask({
        placeId: profile?.placeId ?? undefined,
        cid: profile?.cid ?? undefined,
        keyword: competitor.name,
        depth: 100,
      }),
    ]);

  const businessResponse = businessSettled.status === "fulfilled" ? businessSettled.value : null;
  const business = businessResponse ? businessInfoItem(businessResponse) : null;
  const sitemap = sitemapSettled.status === "fulfilled" ? sitemapSettled.value : null;
  const backlinkResponse = backlinkSettled.status === "fulfilled" ? backlinkSettled.value : null;
  const backlinkResult = backlinkResponse ? firstTaskResult(backlinkResponse) : null;
  const organicResponse = organicSettled.status === "fulfilled" ? organicSettled.value : null;
  const reviewTaskResponse = reviewTaskSettled.status === "fulfilled" ? reviewTaskSettled.value : null;
  const reviewTaskId = reviewTaskResponse?.tasks?.[0]?.id ?? null;
  const totalCost = [businessResponse, backlinkResponse, organicResponse, reviewTaskResponse]
    .filter(Boolean)
    .reduce((sum, response) => sum + responseCost(response!), 0);

  let savedProfile = profile ?? null;
  if (business) {
    const resolvedDomain =
      normalizeDomain(stringValue(business.domain)) ??
      normalizeDomain(stringValue(business.url)) ??
      domain;
    const data = {
      title: stringValue(business.title) ?? competitor.name,
      placeId: stringValue(business.place_id) ?? profile?.placeId ?? null,
      cid: stringValue(business.cid) ?? profile?.cid ?? null,
      address: stringValue(business.address),
      latitude: numberValue(business.latitude),
      longitude: numberValue(business.longitude),
      primaryCategory:
        stringValue(objectValue(business.category)?.title) ?? stringValue(business.category),
      additionalCategories: business.additional_categories
        ? json(business.additional_categories)
        : Prisma.JsonNull,
      phone: stringValue(business.phone),
      websiteUrl: stringValue(business.url) ?? websiteUrl,
      domain: resolvedDomain,
    };
    savedProfile = profile
      ? await prisma.competitorGbpProfile.update({ where: { id: profile.id }, data })
      : await prisma.competitorGbpProfile.create({
          data: { competitorId, isPrimary: true, ...data },
        });

    const ratings = ratingFields(business);
    await prisma.competitorGbpProfileSnapshot.create({
      data: {
        profileId: savedProfile.id,
        ...ratings,
        ratingDistribution: business.rating_distribution
          ? json(business.rating_distribution)
          : Prisma.JsonNull,
        placeTopics: business.place_topics ? json(business.place_topics) : Prisma.JsonNull,
        workHours: business.work_hours ? json(business.work_hours) : Prisma.JsonNull,
        totalPhotos: numberValue(business.total_photos),
        description: stringValue(business.description),
        isClaimed: typeof business.is_claimed === "boolean" ? business.is_claimed : null,
        attributes: business.attributes ? json(business.attributes) : Prisma.JsonNull,
        localBusinessLinks: business.local_business_links
          ? json(business.local_business_links)
          : Prisma.JsonNull,
        rawJson: json(business),
      },
    });
    const services = serviceRows(business.services);
    if (services.length) {
      await prisma.competitorGbpService.createMany({
        data: services.map((service) => ({ profileId: savedProfile!.id, ...service })),
      });
    }
    await prisma.competitorBrand.update({
      where: { id: competitorId },
      data: {
        websiteUrl: websiteUrl ?? stringValue(business.url),
        domain: resolvedDomain,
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
        rawJson: json(backlinkResult),
      },
    });
  }

  const failures = [businessSettled, sitemapSettled, backlinkSettled, organicSettled, reviewTaskSettled]
    .filter((result) => result.status === "rejected")
    .map((result) => (result as PromiseRejectedResult).reason)
    .map((reason) => (reason instanceof Error ? reason.message : String(reason)));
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
    data: { reviewMetrics: json({ ...metrics, status: "COMPLETE", taskId }) },
  });
  return { ready: true, audit: updated };
}
