import { AttributionFirstTouchMethod, type Prisma } from "@prisma/client";
import {
  parseAttributionFromMetadata,
  recordTouchEvent,
  resolvePersonByPhone,
} from "@/lib/attribution";
import { getWebsiteAnalyticsReport } from "./website-analytics";
import { prisma } from "@/lib/prisma";
import type { WebsiteEventInput } from "@/lib/integrations/schemas";

export async function recordMarketingEvent(companyId: string, input: WebsiteEventInput) {
  const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();

  const existing = await prisma.marketingEvent.findFirst({
    where: {
      companyId,
      source: "WEBSITE",
      externalId: input.externalId,
    },
  });

  if (existing) {
    return { event: existing, created: false };
  }

  const event = await prisma.marketingEvent.create({
    data: {
      companyId,
      source: "WEBSITE",
      eventType: input.eventType,
      externalId: input.externalId,
      sessionId: input.sessionId ?? null,
      pagePath: input.pagePath ?? null,
      metadata: (input.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
      occurredAt,
    },
  });

  const clickTypes = new Set(["TEL_CLICK", "SMS_CLICK"]);
  if (clickTypes.has(input.eventType) && input.sessionId && !input.sessionId.startsWith("anon-")) {
    const meta =
      input.metadata && typeof input.metadata === "object" && !Array.isArray(input.metadata)
        ? (input.metadata as Record<string, unknown>)
        : {};
    // The CTA destination is Storm's number. It cannot identify the caller.
    const phone = typeof meta.phone === "string" ? meta.phone : null;
    const person = phone ? await resolvePersonByPhone(companyId, phone) : { customerId: null, leadId: null };
    const method =
      input.eventType === "TEL_CLICK"
        ? AttributionFirstTouchMethod.TEL_CLICK
        : AttributionFirstTouchMethod.SMS_CLICK;

    await recordTouchEvent({
      companyId,
      customerId: person.customerId,
      leadId: person.leadId,
      sessionId: input.sessionId,
      eventType: input.eventType,
      method,
      attribution: parseAttributionFromMetadata(meta),
      phone,
      pagePath: input.pagePath,
      occurredAt,
      metadata: meta,
      // Clicks alone rarely identify a person; stamp when we can resolve one.
      stampFirstTouch: Boolean(person.customerId || person.leadId),
    }).catch(() => {});
  }

  return { event, created: true };
}

export async function getMarketingReport(
  companyId: string,
  params: { from: Date; to: Date }
) {
  const report = await getWebsiteAnalyticsReport(companyId, params);
  return {
    total: report.totalEvents,
    byType: report.byType,
    topPages: report.topPages.map(({ label, count }) => ({ pagePath: label, count })),
  };
}
