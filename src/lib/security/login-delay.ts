import { prisma } from "@/lib/prisma";
import { auditHash, writeSecurityAuditEvent } from "./audit";

export function delaySeconds(failures: number) {
  return failures < 5 ? 0 : Math.min(900, 30 * 2 ** (failures - 5));
}

export async function passwordBackoff(email: string) {
  const failures = await prisma.securityAuditEvent.findMany({
    where: { event: "AUTH_PASSWORD_LOGIN", subjectHash: auditHash("subject", email),
      outcome: "FAILURE", createdAt: { gt: new Date(Date.now() - 900_000) } },
    orderBy: { createdAt: "desc" }, take: 10, select: { createdAt: true },
  });
  if (failures.length < 5) return null;
  const seconds = Math.ceil((failures[0].createdAt.getTime() - Date.now()) / 1000) + delaySeconds(failures.length);
  if (seconds <= 0) return null;
  return Response.json({ error: "Too many failed attempts. Try again later." },
    { status: 429, headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" } });
}

export async function flagFailures(email: string) {
  if (!await passwordBackoff(email)) return;
  const users = await prisma.user.findMany({
    where: { email: email.trim().toLowerCase(), status: "ACTIVE", systemKind: null },
    select: { id: true, companyId: true },
  });
  await Promise.all(users.map(user => writeSecurityAuditEvent({
    event: "REPEATED_FAILURES", outcome: "FAILURE", companyId: user.companyId, resourceType: "User", resourceId: user.id,
  })));
}
