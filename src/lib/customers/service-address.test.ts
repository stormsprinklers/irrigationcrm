import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { type Address, primaryData, sameLocation, serviceLocations, serviceStreet } from "./service-address";
import { addLocation, editLocation, LocationConflict, syncProfileAddress } from "./service-address-write";

const scope = { companyId: "company", customerId: "customer" };
const address = { address: "14 Main St #1", city: "Lehi", state: "UT", zip: "84043" };
const second = { ...address, address: "14 Main St #2" };
const empty = { address: null, city: null, state: null, zip: null };
const first = { ...primaryData(address), id: "original" };
const other = { ...primaryData(second), id: "second", isPrimary: false };

test("an address alone is a service location without a write", () => {
  assert.equal(serviceLocations(address, []).addressOnly, true);
  assert.equal(serviceLocations(address, []).separate, false);
  assert.equal(serviceLocations(empty, []).addressOnly, false);
  assert.equal(serviceStreet({ ...address, address: "P.O. Box 4" }), false);
  assert.equal(serviceStreet({ ...address, address: "  " }), false);
  assert.equal(serviceLocations({ ...address, address: null }, []).separate, true);
});

test("selection preserves IDs, duplicates, and conflicting addresses without sorting the input", () => {
  const sites = [other, first, { ...other, id: "duplicate" }];
  const result = serviceLocations(address, sites);
  assert.deepEqual(result.ordered.map(p => p.id), ["original", "second", "duplicate"]);
  assert.equal(sites[0].id, "second");
  assert.equal(serviceLocations(second, sites).separate, true);
  assert.equal(serviceLocations(empty, [other]).primary?.id, other.id);
  assert.equal(serviceLocations(empty, [other, { ...first, isPrimary: false }]).primary, null);
  assert.equal(serviceLocations(empty, [first, { ...other, isPrimary: true }]).primary, null);
  assert.equal(serviceLocations(address, [other, { ...first, isPrimary: false }]).primary?.id, first.id);
});

test("duplicate detection tolerates case and whitespace but respects unit and ZIP", () => {
  assert.ok(sameLocation(address, { ...address, address: " 14   MAIN st #1 " }));
  assert.ok(!sameLocation(address, second));
  assert.ok(!sameLocation(address, { ...address, zip: "84044" }));
});

// Only the methods used by the transaction helpers. Check scope on every operation.
function fixture(initial: Address, records: typeof first[] = []) {
  const customer = { ...initial };
  const sites = structuredClone(records);
  type Args = { where: { companyId: string; customerId: string; id?: string } };
  function scoped({ where }: Args) {
    assert.equal(where.companyId, scope.companyId);
    assert.equal(where.customerId, scope.customerId);
    return sites.find(s => s.id === where.id)!;
  }
  const tx = {
    $queryRaw(sql: TemplateStringsArray, ...args: string[]) {
      assert.match(sql.join("?"), /FOR UPDATE/);
      assert.deepEqual(args, [scope.customerId, scope.companyId]);
      return [customer];
    },
    customer: {
      update({ where, data }: { where: object; data: Address }) {
        assert.deepEqual(where, { id: scope.customerId, companyId: scope.companyId });
        Object.assign(customer, data);
      },
    },
    customerProperty: {
      findMany(args: Args) { scoped(args); return structuredClone(sites); },
      findFirstOrThrow: scoped,
      create({ data }: { data: typeof first & typeof scope }) {
        assert.equal(data.companyId, scope.companyId);
        assert.equal(data.customerId, scope.customerId);
        const row = { ...data, id: "new-" + sites.length };
        sites.push(row);
        return row;
      },
      updateMany(args: Args) { scoped(args); sites.forEach(p => { p.isPrimary = false; }); },
      update(args: Args & { data: Partial<typeof first> }) { return Object.assign(scoped(args), args.data); },
    },
  } as unknown as Prisma.TransactionClient;
  return { customer, sites, tx };
}

test("repeated enrollment or visit setup reuses the same property", async () => {
  const { sites, tx } = fixture(address);
  const created = await addLocation(tx, scope, primaryData(address), true);
  const reused = await addLocation(tx, scope, primaryData(address), true);
  assert.equal(created.id, reused.id);
  assert.equal(sites.length, 1);
  await assert.rejects(addLocation(tx, scope, primaryData(second), true), LocationConflict);
  await assert.rejects(addLocation(tx, scope, primaryData(address)), LocationConflict);
  assert.equal(sites.length, 1);
});

test("adding another property preserves the original legacy street", async () => {
  const { sites, tx, customer } = fixture(address);
  await addLocation(tx, scope, { ...second, name: "Rental", isPrimary: false });
  assert.deepEqual(sites.map(p => [p.address, p.isPrimary]), [[address.address, true], [second.address, false]]);
  assert.deepEqual(customer, address);
});

test("profile edits create a first property and keep existing site IDs and irrigation data", async () => {
  const { tx, sites } = fixture(empty);
  await syncProfileAddress(tx, scope, address);
  assert.equal(sites.length, 1);
  const original = { ...first, irrigationZoneCount: 7, designProjectId: "plan" };
  const before = fixture(address, [original]);
  await syncProfileAddress(before.tx, scope, second, address);
  assert.deepEqual(before.sites[0], { ...original, ...second, latitude: null, longitude: null });
});

test("stale edits and collisions fail before modifying any locations", async () => {
  const { tx, sites, customer } = fixture(address, [first, other]);
  await assert.rejects(syncProfileAddress(tx, scope, second, address), LocationConflict);
  await assert.rejects(editLocation(tx, scope, first.id, second, second), LocationConflict);
  await assert.rejects(syncProfileAddress(tx, scope, empty, address), LocationConflict);
  await assert.rejects(editLocation(tx, scope, "outside-customer", second), LocationConflict);
  assert.deepEqual(sites, [first, other]);
  assert.deepEqual(customer, address);
});

test("promoting an additional site keeps both IDs and updates an aligned customer address", async () => {
  const { tx, sites, customer } = fixture(address, [first, other]);
  await editLocation(tx, scope, other.id, { isPrimary: true });
  assert.deepEqual(sites.map(p => [p.id, p.isPrimary]), [["original", false], ["second", true]]);
  assert.deepEqual(customer, second);
});

test("separate mailing address and service location never overwrite each other", async () => {
  const mail = { ...address, address: "PO Box 50" };
  const { tx, sites, customer } = fixture(mail, [first]);
  await syncProfileAddress(tx, scope, { ...mail, address: "PO Box 51" });
  assert.deepEqual(sites, [first]);
  await editLocation(tx, scope, first.id, second);
  assert.deepEqual(customer, mail);
});

test("an unmarked sole site stays primary after another site is added", async () => {
  const { tx, sites } = fixture(empty, [{ ...first, isPrimary: false }]);
  await addLocation(tx, scope, { ...second, name: "Rental", isPrimary: false });
  assert.deepEqual(sites.map(p => p.isPrimary), [true, false]);
  assert.equal(sites[0].id, first.id);
});

test("a stale primary flag cannot undo a newer promotion", async () => {
  const { tx, sites } = fixture(address, [first, other]);
  await assert.rejects(editLocation(tx, scope, other.id, { isPrimary: true }, second, true), LocationConflict);
  assert.deepEqual(sites, [first, other]);
});

test("a location name change retains coordinates, service site and history", async () => {
  const site = { ...first, latitude: 40, longitude: -111, visitIds: ["one", "two"] };
  const { tx, sites } = fixture(address, [site]);
  await editLocation(tx, scope, first.id, { name: "Front office" });
  assert.deepEqual(sites[0], { ...site, name: "Front office" });
});
