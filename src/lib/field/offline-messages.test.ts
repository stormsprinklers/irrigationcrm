import assert from "node:assert/strict";
import test from "node:test";
import type { prisma } from "@/lib/prisma";
import { offlineMessages } from "./offline-messages";

const now = new Date("2027-01-08T12:00:00Z");
const user = { id: "employee", companyId: "company", role: "TECH" };
const conversation = {
  id: "thread", customer: { id: "customer", name: "Sample", phone: "5552221234" },
  participantPhone: "5552221234", lastMessageAt: now, scope: "EXTERNAL", smsOpen: true,
};
const row = { id: "item", direction: "INBOUND", readAt: null, conversation };

test("offline message sync only reads seven days, applies service access and expires scheduled customers", async () => {
  const endAt = new Date(now.getTime() + 3600000);
  const db = {
    visit: { findMany({ where }: { where: { companyId: string; OR: unknown[] } }) {
      assert.equal(where.companyId, user.companyId);
      assert.deepEqual(where.OR[0], { assignedUserId: user.id });
      return [{ customerId: "customer", status: "SCHEDULED", startAt: now, endAt }];
    } },
    message: { findMany({ where }: { where: Record<string, unknown> }) {
      assert.deepEqual(where.id, { gt: "cursor" });
      assert.deepEqual(where.sentAt, { gte: new Date("2027-01-01T12:00:00Z"), lte: now });
      assert.deepEqual(where.conversation, {
        companyId: user.companyId, channel: "SMS", scope: "EXTERNAL", customerId: { in: ["customer"] },
      });
      return [row, { ...row, conversation: { ...conversation, participantPhone: "5558889876" } }];
    } },
  } as unknown as typeof prisma;
  const page = await offlineMessages(user, "cursor", now, db, async () => []);
  assert.equal(page.messages.length, 1);
  assert.equal(page.messages[0].expiresAt, endAt.getTime());
  assert.equal(page.messages[0].folder, "field");
  assert.equal(page.messages[0].unread, true);
  assert.equal(page.next, null);
});

test("office sync separates team, closed and open threads and continues full pages", async () => {
  const db = {
    blockedContact: { findMany: () => [] },
    message: { findMany: () => Array.from({ length: 250 }, (_, i) => ({
      ...row, id: String(i), conversation: { ...conversation, smsOpen: i !== 1, scope: i === 0 ? "INTERNAL" : "EXTERNAL" },
    })) },
  } as unknown as typeof prisma;
  const page = await offlineMessages({ ...user, role: "CSR" }, null, now, db);
  assert.deepEqual(page.messages.slice(0, 3).map(entry => entry.folder), ["team", "general", "open"]);
  assert.equal(page.next, "249");
});
