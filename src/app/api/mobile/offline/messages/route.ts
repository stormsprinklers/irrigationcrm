import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { offlineMessages } from "@/lib/field/offline-messages";

// Read-only sync. Opening a live thread also creates read receipts and can
// change its workflow status, neither of which should happen during a download.
export async function GET(request: NextRequest) {
  let user;
  try { user = await requireSessionUser(request); } catch { return unauthorizedResponse(); }
  const page = await offlineMessages(user, request.nextUrl.searchParams.get("after"));
  return NextResponse.json(page, { headers: { "Cache-Control": "private, no-store" } });
}
