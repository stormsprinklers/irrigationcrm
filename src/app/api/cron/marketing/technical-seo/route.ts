import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/security/trusted-request";
import { runMonitor } from "@/lib/marketing/technical-seo";

export const maxDuration = 180;
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;
  if (process.env.VERCEL_ENV !== "production") {
    return NextResponse.json({ error: "Production only" }, { status: 403 });
  }
  const result = await runMonitor();
  return NextResponse.json(result, { status: result?.error ? 502 : 200 });
}
