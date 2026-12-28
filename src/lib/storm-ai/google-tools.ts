import { prisma } from "@/lib/prisma";
import { resolveCompanyTimezone } from "@/lib/datetime/zoned";
import { fetchGbpPerformance, getCompanyAccessToken, requireGbpCompany } from "@/lib/google-business/client";
import { listGbpLocalPosts } from "@/lib/google-business/v4-api";
import { futurePostTime } from "@/lib/google-business/scheduled-posts";
import { getSearchConsoleDashboard } from "@/lib/google-search-console/client";
import { gbpInput, postsInput, reviewsInput, seoInput } from "./google-input";

async function companyZone(companyId: string) {
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  return resolveCompanyTimezone(company.timezone);
}

// Rebuilt on confirmation. A change of destination, asset or time zone invalidates approval.
export async function postSnapshot(companyId: string, input: Record<string, unknown>) {
  const profile = await requireGbpCompany(companyId);
  const zone = await companyZone(companyId);
  const scheduled = input.delivery === "schedule";
  const at = scheduled ? futurePostTime(input.time, zone) : null;
  if (scheduled && (input.zone !== zone || !at)) throw Error("Invalid local schedule");
  const id = String(input.photoId ?? "");
  const select = { fileName: true, createdAt: true };
  const mimeType = { startsWith: "image/" };
  const photo = !id ? null : id.startsWith("media:")
    ? await prisma.companyMediaAsset.findFirstOrThrow({ where: { companyId, id: id.slice(6), mimeType }, select })
    : await prisma.visitAttachment.findFirstOrThrow({ where: { visit: { companyId }, id, mimeType }, select });
  return {
    account: profile.googleBusinessAccountId, location: profile.googleBusinessLocationId,
    business: profile.googleBusinessLocationTitle ?? profile.name, zone, photo,
    publication: at?.toISOString() ?? "Public immediately on approval",
  };
}

function page<T>(rows: T[], offset: number, limit: number) {
  return { rows: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null };
}

export async function googleReport(companyId: string, name: string, args: unknown, db = prisma) {
  if (name === "get_google_reviews") {
    const { start, end, search, technicianId, status, hasReply, limit = 5, offset = 0 } = reviewsInput.parse(args);
    if (start && end && Date.parse(start) >= Date.parse(end)) throw Error("Invalid date range");
    const contains = { contains: search, mode: "insensitive" as const };
    const reviews = await db.gbpReview.findMany({
      where: {
        companyId, status, hasReply,
        ...(start || end ? { createTime: { gte: start, lt: end } } : {}),
        ...(search ? { OR: [{ reviewerName: contains }, { comment: contains }] } : {}),
        ...(technicianId ? { assignments: { some: { userId: technicianId, user: { companyId } } } } : {}),
      },
      orderBy: [{ createTime: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip: offset, take: limit + 1,
      select: {
        reviewId: true, createTime: true, reviewerName: true, comment: true, starRating: true,
        status: true, hasReply: true, assignedManually: true, updatedAt: true,
        assignments: { where: { user: { companyId } }, select: { share: true, user: { select: { id: true, name: true } } } },
      },
    });
    return page(reviews.map(({ assignments, ...review }) => ({
      ...review, technicians: assignments.map(({ user, share }) => ({ ...user, share: Number(share) })),
    })), offset, limit);
  }
  if (name === "get_google_posts") {
    const { source = "queue", offset = 0, limit = 5 } = postsInput.parse(args);
    const zone = await companyZone(companyId);
    const pagination = { skip: offset, take: limit + 1 };
    if (source === "photos") {
      const photos = await db.companyMediaAsset.findMany({
        where: { companyId, mimeType: { startsWith: "image/" } }, ...pagination,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, fileName: true, alt: true, createdAt: true },
      });
      return { zone, ...page(photos.map(({ id, ...p }) => ({ ...p, photoId: "media:" + id })), offset, limit) };
    }
    if (source === "google") {
      const profile = await requireGbpCompany(companyId);
      const posts = await listGbpLocalPosts(companyId, profile.googleBusinessAccountId!, profile.googleBusinessLocationId!);
      return { zone, ...page(posts.slice(offset).map(({ summary, state, createTime, searchUrl }) =>
        ({ summary, state, createTime, searchUrl })), offset, limit) };
    }
    const rows = await db.scheduledGooglePost.findMany({
      where: { companyId }, ...pagination, orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
      select: { id: true, summary: true, photoId: true, scheduledAt: true, status: true, error: true },
    });
    return { zone, ...page(rows, offset, limit) };
  }
  if (name === "get_gbp_analytics") {
    const { days = 28, metric } = gbpInput.parse(args);
    const profile = await requireGbpCompany(companyId);
    const location = profile.googleBusinessLocationId!;
    const { metrics, ...overview } = await fetchGbpPerformance(await getCompanyAccessToken(companyId),
      location, profile.googleBusinessLocationTitle ?? location, days);
    if (metric && !metrics.some(m => m.metric === metric)) throw Error("Unknown metric");
    return { ...overview, metrics: metrics.map(m => ({
      metric: m.metric, label: m.label, total: m.total, dailyValues: metric === m.metric ? m.dailyValues : undefined,
    })) };
  }
  if (name === "get_seo_analytics") {
    const { days = 30, offset = 0, view = "overview" } = seoInput.parse(args);
    const data = await getSearchConsoleDashboard(companyId, days);
    const summary = { overview: data.overview, pageTrendLimited: data.pageTrendLimited };
    if (view === "overview") return { ...summary, queries: data.queries.slice(0, 10), pages: data.pages.slice(0, 10) };
    return { ...summary, view, ...page<unknown>(data[view].slice(offset), offset, 25) };
  }
  throw Error("Unknown Google report");
}
