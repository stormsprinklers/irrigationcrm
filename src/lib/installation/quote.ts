import { createHash } from "node:crypto";
import type { EstimateDTO } from "@/lib/estimates/types";

// Match the option-specific document written by the Designer import transaction.
// A replacement gets a new revision even if the customer-facing total is unchanged.
export function installationQuote(estimate: Pick<EstimateDTO, "lineItems" | "attachments">, optionId: string) {
  const plan = "install_plan_" + createHash("sha256").update(optionId).digest("hex");
  const revision = estimate.attachments.find(file => file.id === plan)?.createdAt;
  if (!revision) return null;
  const system = estimate.lineItems.find(item => item.optionId === optionId &&
    item.id.startsWith("install-line-") && item.sku === "INST-SYSTEM");
  const count = Number(system?.name.match(/^(\d{1,4}) Zone /)?.[1]);
  return { revision, zones: count > 0 ? count : null };
}
