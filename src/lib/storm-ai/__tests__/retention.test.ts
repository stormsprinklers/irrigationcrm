import assert from "node:assert/strict";
import test from "node:test";
import { prisma } from "@/lib/prisma";
import { chatCutoff, currentChatImage, expireChatRows, expireChatUploads } from "../retention";

const now = new Date("2027-01-15T12:00:00Z");
const cutoff = chatCutoff(now);
const stamp = cutoff.getTime();
const path = (ms: number) => `storm-ai/company/thread/${ms}-image.jpg`;

test("the 14 day cutoff includes the boundary and excludes expired and unrelated paths", () => {
  assert.equal(cutoff.toISOString(), "2027-01-01T12:00:00.000Z");
  assert.equal(currentChatImage(path(stamp), cutoff), true);
  assert.equal(currentChatImage(path(stamp - 1), cutoff), false);
  assert.equal(currentChatImage("visits/company/attachment", cutoff), false);
});

test("cleanup scans paged chat uploads and leaves recent files and visit photos alone", async () => {
  const deleted: string[] = [];
  const storage = {
    async list({ prefix, cursor }: { prefix: string; cursor?: string }) {
      assert.equal(prefix, "storm-ai/");
      return cursor ? { blobs: [
        { pathname: path(stamp - 1), uploadedAt: new Date(stamp - 1), url: "expired" },
      ] } : { cursor: "next", blobs: [
        { pathname: path(stamp), uploadedAt: cutoff, url: "recent" },
        { pathname: "visits/company/photo.jpg", uploadedAt: new Date(0), url: "visit" },
      ] };
    },
    async del(urls: string[]) { deleted.push(...urls); },
  };
  assert.equal(await expireChatUploads(cutoff, storage), 1);
  assert.deepEqual(deleted, ["expired"]);
});

test("cleanup removes old turns even in continued threads and retains audit outcomes", async t => {
  const original = prisma.$transaction;
  const removed = { count: 1 };
  const tx = {
    stormAiMessage: { deleteMany: t.mock.fn(() => removed) },
    techAssistSession: { deleteMany: t.mock.fn(() => removed) },
    stormAiAuditLog: { updateMany: t.mock.fn(() => removed) },
    stormAiConversation: { deleteMany: t.mock.fn(() => removed) },
    $executeRaw: t.mock.fn(() => 1),
  };
  Reflect.set(prisma, "$transaction", async (run: (mock: typeof tx) => Promise<unknown>) => run(tx));
  t.after(() => { Reflect.set(prisma, "$transaction", original); });
  await expireChatRows(cutoff);
  assert.deepEqual(tx.stormAiMessage.deleteMany.mock.calls[0].arguments, [{ where: { createdAt: { lt: cutoff } } }]);
  assert.deepEqual(tx.stormAiConversation.deleteMany.mock.calls[0].arguments, [{
    where: { updatedAt: { lt: cutoff }, messages: { none: {} }, techAssistSessions: { none: {} } },
  }]);
  const [audit] = tx.stormAiAuditLog.updateMany.mock.calls[0].arguments as unknown as [{ data: Record<string, unknown> }];
  assert.equal(audit.data.question, "[expired]");
  assert.equal(audit.data.responsePreview, null);
  assert.equal("ok" in audit.data, false);
});
