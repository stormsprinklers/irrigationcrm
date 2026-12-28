import { NextResponse } from "next/server";
import { getSessionUser, forbiddenResponse, unauthorizedResponse, badRequestResponse } from "@/lib/api-auth";
import { canManageCustomers } from "@/lib/customers/permissions";
import { resolveCompanyTimezone } from "@/lib/datetime/zoned";
import { prisma } from "@/lib/prisma";
import { GoogleBusinessApiError, requireGbpCompany } from "@/lib/google-business/client";
import { futurePostTime } from "@/lib/google-business/scheduled-posts";

async function handle(request: Request) {
  const user = await getSessionUser(request);
  if (!user) return unauthorizedResponse();
  if (!canManageCustomers(user.role)) return forbiddenResponse();
  const { companyId } = user;
  const queue = prisma.scheduledGooglePost;
  const company = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  const zone = resolveCompanyTimezone(company.timezone);
  const conflict = () => NextResponse.json({ error: "Post already changed or publishing. Refresh the queue." }, { status: 409 });
  if (request.method !== "GET") {
    const body = await request.json().catch(() => null);
    if (!body || body.zone !== zone) return badRequestResponse("Refresh to confirm the company time zone.");
    const id = String(body.id ?? "");
    if (request.method === "DELETE") {
      const result = await queue.deleteMany({ where: { id, companyId, status: { in: ["SCHEDULED", "FAILED"] } } });
      if (!result.count) return conflict();
    } else {
      const scheduledAt = futurePostTime(body.time, zone);
      if (!scheduledAt) return badRequestResponse("Choose a valid future date and time.");
      if (request.method === "PATCH") {
        const result = await queue.updateMany({ where: { id, companyId, status: "SCHEDULED" }, data: { scheduledAt } });
        if (!result.count) return conflict();
      } else {
        const summary = String(body.summary ?? "").trim();
        if (!summary || summary.length > 1500) return badRequestResponse("Enter 1 to 1,500 characters.");
        const photoId = body.photoId ? String(body.photoId) : null;
        if (photoId) {
          const valid = photoId.startsWith("media:")
            ? await prisma.companyMediaAsset.count({ where: { id: photoId.slice(6), companyId, mimeType: { startsWith: "image/" } } })
            : /^(fb|ig):[0-9_]+$/.test(photoId) || await prisma.visitAttachment.count({
                where: { id: photoId, visit: { companyId }, mimeType: { startsWith: "image/" } },
              });
          if (!valid) return badRequestResponse("Choose an available photo.");
        }
        try {
          const profile = await requireGbpCompany(companyId);
          await queue.create({ data: {
            companyId, scheduledAt, summary, photoId, authorId: user.id,
            accountId: profile.googleBusinessAccountId!, locationId: profile.googleBusinessLocationId!,
          } });
        } catch (error) {
          if (error instanceof GoogleBusinessApiError) return badRequestResponse(error.message);
          throw error;
        }
      }
    }
  }
  const posts = await queue.findMany({
    where: { companyId, status: { in: ["SCHEDULED", "PUBLISHING", "FAILED"] } },
    select: { id: true, summary: true, scheduledAt: true, status: true, error: true, photoId: true },
    orderBy: { scheduledAt: "asc" },
  });
  return NextResponse.json({ zone, posts }, { headers: { "Cache-Control": "private, no-store" } });
}

export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
