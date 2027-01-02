import { currentChatImage } from "@/lib/storm-ai/retention";
import { NextRequest, NextResponse } from "next/server";
import { get } from "@vercel/blob";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { canAccessBlobPath } from "@/lib/blob/urls";
import { getBlobToken } from "@/lib/blob/storage";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const pathname = request.nextUrl.searchParams.get("pathname");

    if (!pathname) return badRequestResponse("pathname is required");
    // Imported history is staff-only. Keep it outside the shared media and portal allowlists.
    const historical = user.companyId === "seed-company" &&
      /^hcp-history\/seed-company\/[a-f0-9]{64}\/[a-f0-9]{64}$/.test(pathname);
    if (!historical && !canAccessBlobPath(user.companyId, pathname)) return forbiddenResponse();

    if (pathname.startsWith("storm-ai/") && !currentChatImage(pathname)) return forbiddenResponse();
    const token = getBlobToken();
    if (!token) {
      return NextResponse.json({ error: "Blob storage is not configured" }, { status: 503 });
    }

    const result = await get(pathname, {
      access: "private",
      token,
    });

    if (!result || result.statusCode !== 200 || !result.stream) {
      return new NextResponse("Not found", { status: 404 });
    }

    return new NextResponse(result.stream, {
      headers: {
        "Content-Type": historical && !/^image\/(png|jpeg|gif|webp|avif)$/.test(result.blob.contentType)
          ? "application/octet-stream" : result.blob.contentType,
        ...(historical ? { "Content-Security-Policy": "default-src 'none'; sandbox" } : {}),
        "Cache-Control": pathname.startsWith("storm-ai/") ? "private, no-store" : "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    console.error("Blob proxy error:", error);
    return NextResponse.json({ error: "Failed to load file" }, { status: 500 });
  }
}
