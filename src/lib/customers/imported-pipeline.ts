import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { buildPipelineIdentitySnapshot } from "@/lib/marketing/pipeline-conversion-identifiers";

type Stage = "QUALIFIED" | "CONVERTED" | "SOLD";
type Milestone = {
  companyId: string; customerId: string; stage: Stage; occurredAt: Date;
  configuredAt: Date | null; leadAt: Date | null; source: string | null;
  estimateId: string | null; estimateTotal: Prisma.Decimal | null;
  invoiceId: string | null; invoiceTotal: Prisma.Decimal | null;
  email: string | null; phone: string | null; gclid: string | null;
  gbraid: string | null; wbraid: string | null; userAgent: string | null;
};

export function importedMilestone(row: Milestone, historyOnly = false) {
  const usePayment = row.stage === "SOLD" || !row.estimateId;
  const sourceEntityId = usePayment ? row.invoiceId : row.estimateId;
  const identity = buildPipelineIdentitySnapshot(row);
  const canDeliver = !historyOnly && !!row.configuredAt && row.occurredAt >= row.configuredAt &&
    (!row.leadAt || row.occurredAt >= row.leadAt) &&
    !!(identity.gclid || identity.gbraid || identity.wbraid || identity.emailSha256 || identity.phoneSha256);
  return {
    canDeliver,
    event: {
      id: randomUUID(), companyId: row.companyId, customerId: row.customerId,
      stage: row.stage, occurredAt: row.occurredAt, currency: "USD",
      value: row.stage === "QUALIFIED" ? null : usePayment ? row.invoiceTotal : row.estimateTotal,
      sourceEntityType: sourceEntityId ? (usePayment ? "INVOICE" : "ESTIMATE") : null,
      sourceEntityId,
      eventSource: /sms|text|message/i.test(row.source ?? "") ? "MESSAGE" :
        /call|phone|receptionist/i.test(row.source ?? "") ? "CALL" : "WEB",
      ...(canDeliver ? identity : {}),
    },
  };
}

// Importers and the deployment rollup can set milestone dates without going
// through advanceCustomerPipeline. Only reconcile companies using HCP, from
// their first tracked lead forward. Never infer a sale from an unpaid invoice.
export async function reconcileImportedPipeline(options: {
  companyId?: string; historyOnly?: boolean; dryRun?: boolean;
} = {}) {
  const rows = await prisma.$queryRaw<Milestone[]>(Prisma.sql`
    WITH tracked AS (
      SELECT c.id, c."googleAdsPipelineConfiguredAt" AS configured,
        (SELECT min(e."occurredAt") FROM "PipelineConversionEvent" e
         WHERE e."companyId" = c.id AND e.stage = 'LEAD') AS start
      FROM "Company" c
      WHERE EXISTS (SELECT 1 FROM "HcpEntityMapping" h WHERE h."companyId"=c.id AND h."entityType" IN ('INVOICE','ESTIMATE'))
        ${options.companyId ? Prisma.sql`AND c.id = ${options.companyId}` : Prisma.empty}
    )
    SELECT c.id AS "companyId", u.id AS "customerId", s.stage, s.dt AS "occurredAt",
      c.configured AS "configuredAt", u."pipelineLeadAt" AS "leadAt", u."pipelineLeadSource" AS source,
      a.id AS "estimateId", a.total AS "estimateTotal", b.id AS "invoiceId", b.total AS "invoiceTotal",
      u.email, u.phone, u.gclid, u.gbraid, u.wbraid, u."userAgent"
    FROM tracked c JOIN "Customer" u ON u."companyId"=c.id
    CROSS JOIN LATERAL (VALUES ('QUALIFIED',u."pipelineQualifiedAt"),
      ('CONVERTED',u."pipelineConvertedAt"),('SOLD',u."pipelineSoldAt")) s(stage,dt)
    LEFT JOIN LATERAL (
      SELECT x.id,x.total FROM "Estimate" x WHERE x."companyId"=c.id AND x."customerId"=u.id
        AND ((s.stage='QUALIFIED' AND x."sentAt"=s.dt) OR
          (x.status IN ('APPROVED','CONVERTED') AND coalesce(x."approvedAt", x."updatedAt")=s.dt))
      ORDER BY x.id LIMIT 1
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT i.id,i.total FROM "Invoice" i JOIN "Payment" p ON p."invoiceId"=i.id
      WHERE i."companyId"=c.id AND i."customerId"=u.id AND p."paidAt"=s.dt
        AND p."refundedAt" IS NULL AND p.amount>0
      ORDER BY i.id LIMIT 1
    ) b ON true
    WHERE s.dt BETWEEN c.start AND (now() AT TIME ZONE 'UTC') AND NOT u."givingProgramOnly"
      AND u."pipelineStage" <> 'DISQUALIFIED' AND (s.stage <> 'SOLD' OR b.id IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM "PipelineConversionEvent" e
        WHERE e."companyId"=c.id AND e."customerId"=u.id AND e.stage::text=s.stage)
    ORDER BY s.dt,u.id,s.stage LIMIT 1000
  `);
  const plans = rows.map(row => importedMilestone(row, options.historyOnly));
  const byStage = { QUALIFIED: 0, CONVERTED: 0, SOLD: 0 };
  for (const plan of plans) byStage[plan.event.stage]++;
  if (!plans.length || options.dryRun) return { byStage, created: 0, queued: 0 };
  return prisma.$transaction(async tx => {
    const inserted = await tx.pipelineConversionEvent.createManyAndReturn({
      data: plans.map(p => p.event), skipDuplicates: true, select: { id: true },
    });
    const eligible = new Set(plans.filter(p => p.canDeliver).map(p => p.event.id as string));
    const deliveries = inserted.filter(e => eligible.has(e.id));
    if (deliveries.length) await tx.pipelineConversionDelivery.createMany({
      data: deliveries.map(e => ({ eventId: e.id, platform: "GOOGLE" as const })), skipDuplicates: true,
    });
    return { byStage, created: inserted.length, queued: deliveries.length };
  }, { timeout: 20000 });
}
