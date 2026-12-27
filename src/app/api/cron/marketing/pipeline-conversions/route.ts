import { NextResponse } from "next/server";
import { processPipelineConversionDeliveries } from "@/lib/marketing/pipeline-conversion-delivery";
import { authorizeCronRequest } from "@/lib/security/trusted-request";
import { reconcileImportedPipeline } from "@/lib/customers/imported-pipeline";
import { retryPendingGoogleValidation } from "@/lib/google-ads/client";

export const maxDuration = 60;

export async function GET(request: Request) {
  const denied = authorizeCronRequest(request);
  if (denied) return denied;

  const quarterHour = new Date().getUTCMinutes() % 15 === 0;
  const [result, imported, validation] = await Promise.all([
    processPipelineConversionDeliveries(75),
    quarterHour ? reconcileImportedPipeline() : null,
    quarterHour ? retryPendingGoogleValidation() : null,
  ]);
  return NextResponse.json({ ok: true, ...result, imported, validation });
}
