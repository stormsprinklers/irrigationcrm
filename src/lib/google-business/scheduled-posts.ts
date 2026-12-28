import { zonedWallTimeInputToUtc } from "@/lib/datetime/zoned";
import { prisma } from "@/lib/prisma";
import { requireGbpCompany } from "./client";
import { resolveGbpLocalPostPhotoSourceUrl } from "./gbp-media-upload";
import { createGbpLocalPost } from "./v4-api";

export function futurePostTime(input: unknown, zone: string, now = Date.now()) {
  if (typeof input !== "string" || input.length !== 16) return null;
  const date = zonedWallTimeInputToUtc(input, zone);
  return date.getTime() > now ? date : null;
}

const queue = prisma.scheduledGooglePost;
const defaults = {
  queue, company: requireGbpCompany, photo: resolveGbpLocalPostPhotoSourceUrl, send: createGbpLocalPost,
};
export async function publishDueGooglePosts(deps = defaults, now = new Date()) {
  const { queue, company, photo, send } = deps;
  // An interrupted Google request might have succeeded. Never replay it automatically.
  await queue.updateMany({
    where: { status: "PUBLISHING", updatedAt: { lt: new Date(now.getTime() - 15 * 60_000) } },
    data: { status: "FAILED", error: "Posting interrupted. Check Google before posting again." },
  });
  const due = await queue.findMany({
    where: { status: "SCHEDULED", scheduledAt: { lte: now } },
    orderBy: { scheduledAt: "asc" }, take: 5,
  });
  let published = 0, failed = 0;
  for (const post of due) {
    const { id, companyId, accountId, locationId, summary, photoId, scheduledAt } = post;
    const claim = await queue.updateMany({
      where: { id, companyId, scheduledAt, status: "SCHEDULED" },
      data: { status: "PUBLISHING" },
    });
    if (!claim.count) continue;
    let error = "Check your Google Business Profile connection.";
    try {
      const current = await company(companyId);
      if (current.googleBusinessAccountId !== accountId || current.googleBusinessLocationId !== locationId) {
        error = "The connected Google location changed. Nothing was sent.";
        throw new Error(error);
      }
      error = "Photo unavailable. Check the original image and its size.";
      const url = photoId ? await photo({ companyId, photoId }) : null;
      error = "Publication unconfirmed. Check Google before posting again.";
      const result = await send(companyId, accountId, locationId, summary, url);
      await queue.update({ where: { id }, data: { status: "PUBLISHED", googleName: result.name } });
      published++;
    } catch {
      await queue.updateMany({ where: { id, status: "PUBLISHING" }, data: { status: "FAILED", error } });
      failed++;
    }
  }
  return { published, failed };
}
