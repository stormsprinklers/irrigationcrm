import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { galleryVisitScope } from "@/lib/gallery/access";
import type { GbpJobPhotoDto } from "@/lib/google-business/engagement-types";
import { fetchRecentSocialPhotos } from "@/lib/meta/social-photos";
import { prisma } from "@/lib/prisma";

const DAYS = 14;

export async function GET(request: Request) {
  try {
    const user = await requireSessionUser();
    const since = new Date();
    since.setDate(since.getDate() - DAYS);

    if (new URL(request.url).searchParams.get("source") === "social") {
      const photos = await fetchRecentSocialPhotos(user.companyId, DAYS);
      return NextResponse.json({ photos, days: DAYS });
    }
    const attachments = await prisma.visitAttachment.findMany({
        where: {
          mimeType: { startsWith: "image/" },
          createdAt: { gte: since },
          visit: await galleryVisitScope(user),
        },
        orderBy: { createdAt: "desc" },
        take: 120,
        select: {
          id: true,
          fileName: true,
          mimeType: true,
          createdAt: true,
          visit: {
            select: {
              id: true,
              title: true,
              startAt: true,
            },
          },
        },
    });

    const visitPhotos: GbpJobPhotoDto[] = attachments.map((row) => ({
      id: row.id,
      source: "visit",
      fileName: row.fileName,
      mimeType: row.mimeType,
      previewUrl: `/api/gallery/${encodeURIComponent(row.id)}?thumbnail=small`,
      visitId: row.visit.id,
      visitTitle: row.visit.title,
      visitStartAt: row.visit.startAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
      permalink: null,
    }));

    return NextResponse.json({ photos: visitPhotos, days: DAYS });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    const message = error instanceof Error ? error.message : "Failed to load visit photos";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
