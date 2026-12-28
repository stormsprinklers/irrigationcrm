import test from "node:test";
import assert from "node:assert/strict";
import { mcpToolsForRole } from "../permissions";
import { parseBulk, parseOperation } from "../operations";
import { googleReport } from "../google-tools";
import type { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

test("Google reads require an admin, posting requires a separate proposal scope", () => {
  const reads = ["get_google_reviews", "get_google_posts", "get_gbp_analytics", "get_seo_analytics"];
  const propose = "propose_google_post";
  const list = mcpToolsForRole("ADMIN", false);
  for (const name of reads) {
    const tool = list.find(t => t.name === name);
    assert.equal(tool?.annotations.readOnlyHint, true);
    assert.equal(tool?.inputSchema.additionalProperties, false);
  }
  assert.equal(list.some(t => t.name === propose), false);
  assert.equal(mcpToolsForRole("ADMIN", true).find(t => t.name === propose)?.annotations.readOnlyHint, false);
  for (const role of ["MANAGER", "CSR", "TECH", "INSTALLER", "MARKETER"]) {
    assert.equal(mcpToolsForRole(role, true).some(t => [...reads, propose].includes(t.name)), false);
  }
});

test("public posts need explicit delivery, strict input, individual approval and a local schedule", () => {
  const now = { summary: "Test", delivery: "publish_now" };
  const later = { ...now, delivery: "schedule", zone: "America/Denver", time: "2030-05-01T09:30", photoId: "media:abc" };
  const parse = (input: unknown) => parseOperation("ADMIN", "google_post", input);
  assert.deepEqual(parse(now), now);
  assert.deepEqual(parse(later), later);
  for (const input of [{ summary: "Test" }, { ...now, summary: " " }, { ...now, summary: "a".repeat(1501) },
    { ...now, locationId: "other" }, { ...now, photoId: "https://example.org" }, { ...now, time: later.time },
    { ...later, zone: undefined }, { ...later, time: undefined }, { ...later, time: later.time + "Z" }]) {
    assert.throws(() => parse(input));
  }
  assert.throws(() => parseBulk("ADMIN", { operation: "google_post", items: [now, later] }));
  assert.throws(() => parseOperation("MANAGER", "google_post", now));
});

test("Google reports reject tenant overrides and unbounded inputs before calling providers", async () => {
  for (const name of ["get_google_reviews", "get_google_posts", "get_gbp_analytics", "get_seo_analytics"]) {
    await assert.rejects(googleReport("one", name, { companyId: "two" }));
  }
  await assert.rejects(googleReport("one", "get_google_reviews", { limit: 200 }));
  await assert.rejects(googleReport("one", "get_google_reviews", { start: "2026-02-01T00:00:00Z", end: "2026-01-01T00:00:00Z" }));
  await assert.rejects(googleReport("one", "get_gbp_analytics", { days: 91 }));
  await assert.rejects(googleReport("one", "get_seo_analytics", { view: "other" }));
});

test("review results preserve shared credit and return a next page without leaking cross-company staff", async t => {
  const row = { reviewId: "r", assignments: [
    { user: { id: "a", name: "A" }, share: "0.5" }, { user: { id: "b", name: "B" }, share: "0.5" },
  ] };
  const query = t.mock.fn(async (params: Prisma.GbpReviewFindManyArgs) => {
    assert.equal(params.where?.companyId, "org");
    return [row, { ...row, assignments: [] }];
  });
  const db = { gbpReview: { findMany: query } } as unknown as typeof prisma;
  const result = await googleReport("org", "get_google_reviews", { limit: 1, technicianId: "a" }, db);
  const args = query.mock.calls[0].arguments[0];
  assert.deepEqual(args.where?.assignments, { some: { userId: "a", user: { companyId: "org" } } });
  assert.deepEqual((args.select?.assignments as { where: unknown }).where, { user: { companyId: "org" } });
  assert.equal(args.take, 2);
  assert.deepEqual(result, { nextOffset: 1, rows: [{ reviewId: "r", technicians: [
    { id: "a", name: "A", share: 0.5 }, { id: "b", name: "B", share: 0.5 },
  ] }] });
});
