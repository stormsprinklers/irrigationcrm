import { createHash } from "node:crypto";
import type { GooglePipelineConversionActions } from "./types";

export const INGEST_URL = "https://datamanager.googleapis.com/v1/events:ingest";
export const REFERENCE = "pipeline";

export function findPipelineAction<T>(actions: Map<string,T>, name: string) {
  // Some installations imported the same four stages through Sheets before Radar.
  return actions.get(name) ?? actions.get(name.replace(/^CRM Pipeline - /, "Offline - "));
}

type Issue = { reason?: string; field?: string; description?: string };
type ApiError = { message?: string; details?: (Issue & { fieldViolations?: Issue[] })[] };

export function managerError(error: ApiError | undefined, synthetic = false) {
  const details = error?.details ?? [];
  const causes = details.flatMap(d => d.fieldViolations ?? []).slice(0, 3)
    .map(v => [v.field, v.reason, synthetic ? v.description : null].filter(Boolean).join(" ")).filter(Boolean);
  if (causes.length) return causes.join(" · ").slice(0, 600);
  return [details.find(d => d.reason)?.reason, error?.message].filter(Boolean).join(" ").slice(0, 400);
}

export function pipelineDestination(action: string, client: string, login: string | null) {
  const match = /^customers\/(\d+)\/conversionActions\/(\d+)$/.exec(action);
  // Older direct-account installations stored just the numeric action ID.
  const accountId = match?.[1] ?? client;
  const productDestinationId = match?.[2] ?? action;
  if (![client, accountId, login ?? client, productDestinationId].every(v => /^\d+$/.test(v))) {
    throw new Error("Invalid Google Ads conversion destination");
  }
  return {
    reference: REFERENCE,
    operatingAccount: { accountType: "GOOGLE_ADS", accountId },
    loginAccount: { accountType: "GOOGLE_ADS", accountId: login ?? accountId },
    productDestinationId,
  };
}

// Validate each destination without inserting test conversions or using customer data.
export async function validatePipelineActions(
  token: string, owner: string, login: string, actions: GooglePipelineConversionActions
) {
  await Promise.all(Object.entries(actions).map(async ([stage, action]) => {
    if (!action) throw new Error(`Missing action for ${stage}`);
    const res = await fetch(INGEST_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        validateOnly: true, encoding: "HEX",
        destinations: [pipelineDestination(action, owner, login)],
        events: [{
          destinationReferences: [REFERENCE],
          eventTimestamp: new Date(Date.now() - 60000).toISOString(),
          transactionId: `validation-${stage}`, eventSource: "WEB",
          userData: { userIdentifiers: [{
            emailAddress: createHash("sha256").update("radar-validation@example.com").digest("hex"),
          }] },
          ...(["converted", "sold"].includes(stage) ? { conversionValue: 1, currency: "USD" } : {}),
        }],
      }),
    });
    const result = await res.json().catch(() => null);
    if (!res.ok || !result || result.error || result.fieldWarnings?.length) {
      const issue = managerError(result?.error, true) || result?.fieldWarnings?.[0]?.message ||
        result?.fieldWarnings?.[0]?.reason || "Check authorization or event format";
      throw new Error(`Data Manager validation for ${stage} (HTTP ${res.status}): ${issue}`);
    }
  }));
}
