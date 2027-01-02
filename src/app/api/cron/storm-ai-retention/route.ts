import { NextResponse } from "next/server";
import { authorizeCronRequest } from "@/lib/security/trusted-request";
import { chatCutoff, expireChatRows, expireChatUploads } from "@/lib/storm-ai/retention";

export const maxDuration = 300;

export async function GET(request: Request) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;
  const cutoff = chatCutoff();
  const rows = await expireChatRows(cutoff);
  const uploads = await expireChatUploads(cutoff);
  return NextResponse.json({ ok: true, ...rows, uploads });
}
