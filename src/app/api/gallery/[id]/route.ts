import { get } from "@vercel/blob";
import sharp from "sharp";
import { getSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getBlobToken } from "@/lib/blob/storage";
import { blobPathnameFromUrl, canAccessBlobPath, isBlobStorageUrl } from "@/lib/blob/urls";
import { galleryVisitScope } from "@/lib/gallery/access";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser(request);
  if (!user) return unauthorizedResponse();
  const { id } = await params;
  const file = await prisma.visitAttachment.findFirst({
    where: { id, visit: await galleryVisitScope(user) },
    select: { blobUrl: true },
  });
  const path = file && isBlobStorageUrl(file.blobUrl) && blobPathnameFromUrl(file.blobUrl);
  if (!path || (!canAccessBlobPath(user.companyId, path) &&
    !(user.companyId === "seed-company" && /^hcp-history\/seed-company\/[a-f0-9]{64}\/[a-f0-9]{64}$/.test(path)))) {
    return new Response(null, { status: 404 });
  }
  const blob = await get(path, { access: "private", token: getBlobToken() });
  if (!blob || blob.statusCode !== 200) return new Response(null, { status: 404 });
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  });
  const thumbnailSize = new URL(request.url).searchParams.get("thumbnail");
  if (thumbnailSize !== null) {
    const size = thumbnailSize === "small" ? 220 : 420;
    try {
      const bytes = await new Response(blob.stream).arrayBuffer();
      const thumbnail = await sharp(bytes, { limitInputPixels: 65_000_000 })
        .rotate().resize(size, size, { fit: "cover", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      headers.set("Content-Type", "image/webp");
      headers.set("Cache-Control", thumbnailSize === "small" ? "private, max-age=3600" : "private, max-age=300");
      headers.set("Vary", "Cookie, Authorization");
      return new Response(new Uint8Array(thumbnail), { headers });
    } catch {
      return new Response(null, { status: 422 });
    }
  }
  const type = blob.blob.contentType;
  headers.set("Content-Type", /^image\/(png|jpeg|gif|webp|avif)$/.test(type) ? type : "application/octet-stream");
  headers.set("X-Gallery-File", "1");
  headers.set("X-Gallery-Bytes", String(blob.blob.size));
  return new Response(blob.stream, { headers });
}
