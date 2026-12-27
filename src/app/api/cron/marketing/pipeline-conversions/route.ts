import { NextResponse } from "next/server";
import { processPipelineConversionDeliveries } from "@/lib/marketing/pipeline-conversion-delivery";
import { authorizeCronRequest } from "@/lib/security/trusted-request";
import { reconcileImportedPipeline } from "@/lib/customers/imported-pipeline";

export const maxDuration = 60;

export async function GET(request: Request) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;

  const [result, imported] = await Promise.all([
    processPipelineConversionDeliveries(75),
    new Date().getUTCMinutes() % 15 === 0 ? reconcileImportedPipeline() : null,
  ]);
  return NextResponse.json({ ok: true, ...result, imported });
}
