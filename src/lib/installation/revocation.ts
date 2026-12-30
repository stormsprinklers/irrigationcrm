import { prisma } from "@/lib/prisma";

// Each launch belongs to one authenticated browser login. A different login
// from the same user or a native device retains its own independent grants.
export async function revokeInstallationLeases(login: string) {
  if (!login) return;
  await prisma.mobileSession.updateMany({
    where: { id: { startsWith: "install:" + login + ":" }, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
