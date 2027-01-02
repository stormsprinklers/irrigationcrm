import { prisma } from "@/lib/prisma";

export async function expireSentEstimate(id: string, expiresAt: Date, now = new Date()) {
  if (expiresAt >= now) return false;
  return prisma.$transaction(async tx => {
    const changed = await tx.estimate.updateMany({
      where: { id, status: "SENT", expiresAt }, data: { status: "EXPIRED" },
    });
    if (!changed.count) return false;
    await tx.notificationJob.updateMany({
      where: { estimateId: id, event: "ESTIMATE_FOLLOW_UP", processedAt: null },
      data: { processedAt: now },
    });
    return true;
  });
}

// A failed transaction leaves the sent record eligible on the next worker pass.
export async function expireDueEstimates(now: Date) {
  const due = await prisma.estimate.findMany({
    where: { status: "SENT", expiresAt: { lt: now } }, select: { id: true, expiresAt: true },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }], take: 40,
  });
  for (const item of due) {
    if (item.expiresAt) await expireSentEstimate(item.id, item.expiresAt, now)
      .catch(() => console.error("Estimate expiry deferred"));
  }
}
