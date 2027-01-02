import { createHash } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

type Scope = { companyId: string; id: string };
export class RequestConflict extends Error {}

// Reserve the request and create the aggregate in the same transaction. A competing
// insert waits for commit (and can take over if the first request rolls back).
export async function createOnce(
  actor: Scope,
  operation: "lead" | "estimate",
  key: string | null,
  payload: unknown,
  create: (tx: Prisma.TransactionClient) => Promise<string>
) {
  const { companyId, id: actorId } = actor;
  if (key !== null && !/^[a-zA-Z0-9_-]{16,100}$/.test(key)) throw new RequestConflict();
  const digest = createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  return prisma.$transaction(async tx => {
    if (!key) return { id: await create(tx), fresh: true };
    const inserted = await tx.$executeRaw`
      INSERT INTO "CreateRequest" ("companyId", "actorId", "operation", "key", "digest")
      VALUES (${companyId}, ${actorId}, ${operation}, ${key}, ${digest})
      ON CONFLICT DO NOTHING`;
    if (!inserted) {
      const [prior] = await tx.$queryRaw<{ digest: string; recordId: string | null }[]>`
        SELECT "digest", "recordId" FROM "CreateRequest"
        WHERE "companyId" = ${companyId} AND "actorId" = ${actorId}
          AND "operation" = ${operation} AND "key" = ${key}`;
      if (!prior?.recordId || prior.digest !== digest) throw new RequestConflict();
      return { id: prior.recordId, fresh: false };
    }
    const id = await create(tx);
    await tx.$executeRaw`
      UPDATE "CreateRequest" SET "recordId" = ${id}
      WHERE "companyId" = ${companyId} AND "actorId" = ${actorId}
        AND "operation" = ${operation} AND "key" = ${key}`;
    return { id, fresh: true };
  });
}
