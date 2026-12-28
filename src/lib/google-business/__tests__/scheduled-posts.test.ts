import assert from "node:assert/strict";
import { it } from "node:test";
import { futurePostTime, publishDueGooglePosts } from "../scheduled-posts";

const now = new Date("2026-01-01T00:00:00Z");
it("uses the company clock and rejects past times and the missing spring hour", () => {
  const time = (s: string) => futurePostTime(s, "America/Denver", now.getTime());
  assert.equal(time("2026-01-10T09:30")?.toISOString(), "2026-01-10T16:30:00.000Z");
  assert.equal(time("2026-07-10T09:30")?.toISOString(), "2026-07-10T15:30:00.000Z");
  for (const s of ["2025-01-01T00:00", "2026-03-08T02:30", "2026-02-30T12:00", ""]) assert.equal(time(s), null);
});

function fixture() {
  const post = { id: "p", companyId: "c", scheduledAt: now, accountId: "a", locationId: "l", summary: "Test", photoId: "photo" };
  const state = { status: "SCHEDULED", location: "l", deliveries: 0, fails: false };
  const deps = {
    queue: {
      findMany: async ({ where }: { where: { scheduledAt: { lte: Date }; status: string } }) => {
        assert.deepEqual(where, { scheduledAt: { lte: now }, status: "SCHEDULED" });
        return [post];
      },
      updateMany: async ({ where, data }: { where: Partial<typeof post> & { status: string }; data: { status: string } }) => {
        if (!where.id) return { count: 0 };
        if (where.status === "SCHEDULED") assert.deepEqual(where, { id: "p", companyId: "c", scheduledAt: now, status: "SCHEDULED" });
        if (state.status !== where.status) return { count: 0 };
        state.status = data.status;
        return { count: 1 };
      },
      update: async () => { state.status = "PUBLISHED"; },
    },
    company: async () => ({ googleBusinessAccountId: "a", googleBusinessLocationId: state.location }),
    photo: async (arg: unknown) => {
      assert.deepEqual(arg, { companyId: "c", photoId: "photo" });
      return "photo-url";
    },
    send: async (...args: unknown[]) => {
      state.deliveries++;
      assert.deepEqual(args, ["c", "a", "l", "Test", "photo-url"]);
      if (state.fails) throw new Error("timeout");
      return { name: "published" };
    },
  };
  return { state, run: () => publishDueGooglePosts(deps as unknown as Parameters<typeof publishDueGooglePosts>[0], now) };
}
it("claims once across two overlapping workers and uses the original photo", async () => {
  const { run, state } = fixture();
  await Promise.all([run(), run()]);
  assert.equal(state.deliveries, 1);
  assert.equal(state.status, "PUBLISHED");
});
it("skips a canceled post and blocks a changed location", async () => {
  const { run, state } = fixture();
  state.status = "CANCELED";
  assert.deepEqual(await run(), { published: 0, failed: 0 });
  state.status = "SCHEDULED";
  state.location = "different";
  assert.equal((await run()).failed, 1);
  assert.equal(state.deliveries, 0);
});
it("does not replay a possibly successful post after a timeout", async () => {
  const { run, state } = fixture();
  state.fails = true;
  await run();
  await run();
  assert.equal(state.status, "FAILED");
  assert.equal(state.deliveries, 1);
});
