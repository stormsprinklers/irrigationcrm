import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { dataForSeoPost, responseCost } from "@/lib/dataforseo/client";
import { normalizeOrganicResult, sourceObject } from "@/lib/marketing/competitor-source-data";
import { prisma } from "@/lib/prisma";

export const maxDuration = 90;

export async function POST() {
  try {
    const user = await requireSessionUser();
    const audits = await prisma.competitorAuditSnapshot.findMany({
      where: { competitor: { companyId: user.companyId, isActive: true }, organicJson: { not: Prisma.AnyNull } },
      orderBy: { capturedAt: "desc" },
      select: { id: true, organicJson: true },
    });
    const pending = new Set<string>();
    for (const audit of audits) normalizeOrganicResult(audit.organicJson, { pending });
    const destinations = new Map<string, string | null>();
    let costUsd = 0;
    let failedBatches = 0;
    const urls = [...pending].slice(0, 500);
    const requests = urls.filter((_, index) => index % 100 === 0).map((_, index) =>
      dataForSeoPost("/v3/appendix/goto_url_converter", { goto_urls: urls.slice(index * 100, (index + 1) * 100) })
    );
    for (const result of await Promise.allSettled(requests)) {
      if (result.status === "rejected") {
        failedBatches += 1;
        continue;
      }
      costUsd += responseCost(result.value);
      for (const row of result.value.tasks?.[0]?.result ?? []) {
        const item = sourceObject(row);
        if (typeof item.goto === "string" && pending.has(item.goto)) {
          destinations.set(item.goto, typeof item.url === "string" ? item.url : null);
        }
      }
    }
    const updates = audits.flatMap((audit) => {
      const organicJson = normalizeOrganicResult(audit.organicJson, { destinations }) as Prisma.InputJsonValue;
      if (JSON.stringify(organicJson) === JSON.stringify(audit.organicJson)) return [];
      return [prisma.competitorAuditSnapshot.updateMany({
        where: { id: audit.id, competitor: { companyId: user.companyId } },
        data: { organicJson },
      })];
    });
    await prisma.$transaction(updates);
    return NextResponse.json({
      resolved: [...destinations.values()].filter(Boolean).length,
      unavailable: [...destinations.values()].filter((url) => url === null).length,
      remaining: pending.size - destinations.size,
      failedBatches,
      costUsd,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Unable to repair competitor organic links", error);
    return NextResponse.json({ error: "Unable to repair saved organic links" }, { status: 500 });
  }
}
