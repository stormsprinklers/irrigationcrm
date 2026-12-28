import { NextRequest, NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/security/trusted-request";
import { publishDueGooglePosts } from "@/lib/google-business/scheduled-posts";

export const maxDuration = 120;
export async function GET(request: NextRequest) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;
  return NextResponse.json(await publishDueGooglePosts());
}
