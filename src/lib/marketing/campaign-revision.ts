import { CampaignChannel, CampaignFlowNodeType, type Prisma } from "@prisma/client";
import type { CampaignFlowNodeInput } from "@/lib/marketing/types";
import { replaceFlowNodes } from "./flow-engine";
import { overBudget, limitMessage } from "./sms-budget";

type Step = {
  channel?: CampaignChannel; bodyText: string; bodyHtml?: string; subject?: string;
  sortOrder?: number; delayDays?: number;
};
export type Revision = { nodes?: CampaignFlowNodeInput[]; steps?: Step[] };

export function validateRevision(revision: Revision, company: string, fallback: CampaignChannel) {
  if (!revision || typeof revision !== "object") return "Invalid campaign";
  const { nodes, steps } = revision;
  if (nodes !== undefined) {
    if (!Array.isArray(nodes) || nodes.length === 0 || nodes.length > 500) return "Invalid flow";
    const ids = new Set<string>();
    for (const node of nodes) {
      if (!node || !Object.hasOwn(CampaignFlowNodeType, node.type) || !node.config ||
        typeof node.config !== "object" || Array.isArray(node.config)) return "Invalid campaign step";
      if (node.id) {
        if (typeof node.id !== "string" || ids.has(node.id)) return "Invalid step reference";
        ids.add(node.id);
      }
      if (node.type === "SEND_SMS" && overBudget(company, String(node.config.bodyText ?? ""))) return limitMessage;
    }
  } else if (!Array.isArray(steps) || steps.length === 0 || steps.length > 500) return "Invalid steps";
  if (steps !== undefined) {
    if (!Array.isArray(steps) || steps.length > 500) return "Invalid steps";
    for (const step of steps) {
      if (!step || typeof step.bodyText !== "string" || !Object.hasOwn(CampaignChannel, step.channel ?? fallback)
        || !Number.isSafeInteger(step.delayDays ?? 0) || (step.delayDays ?? 0) < 0) return "Invalid message";
      if ((step.channel ?? fallback) === "SMS" && overBudget(company, step.bodyText)) return limitMessage;
    }
  }
  return null;
}

export async function saveRevision(tx: Prisma.TransactionClient, campaignId: string, revision: Revision, channel: CampaignChannel) {
  if (revision.nodes) return replaceFlowNodes(tx, campaignId, revision.nodes);
  const steps = revision.steps;
  if (!steps?.length) throw new Error("Missing campaign steps");
  await tx.campaignStep.deleteMany({ where: { campaignId } });
  await tx.campaignStep.createMany({ data: steps.map((step, index) => ({
    campaignId, channel: step.channel ?? channel, bodyText: step.bodyText, bodyHtml: step.bodyHtml ?? null,
    sortOrder: step.sortOrder ?? index, delayDays: step.delayDays ?? 0, subject: step.subject ?? null,
  })) });
  return [];
}
