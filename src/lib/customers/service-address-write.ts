import type { Prisma } from "@prisma/client";
import {
  type Address, addressFields, addressOf, hasAddress, primaryData,
  sameLocation, serviceLocations, serviceStreet,
} from "./service-address";

type Tx = Prisma.TransactionClient;
type Scope = { customerId: string; companyId: string };
export class LocationConflict extends Error {}
const refresh = "Service addresses have changed. Refresh the profile before saving.";

export async function lockLocations(tx: Tx, scope: Scope) {
  // Lock the parent even when there are no children yet. Two tabs can request
  // the first property at once. Never rely on a count sent by the browser.
  const [customer] = await tx.$queryRaw<Address[]>`
    SELECT address, city, state, zip FROM "Customer"
    WHERE id = ${scope.customerId} AND "companyId" = ${scope.companyId} FOR UPDATE`;
  if (!customer) throw new LocationConflict(refresh);
  const sites = await tx.customerProperty.findMany({
    where: scope,
    select: { id: true, isPrimary: true, address: true, city: true, state: true, zip: true },
  });
  return { customer, sites, ...serviceLocations(customer, sites) };
}

type Snapshot = Awaited<ReturnType<typeof lockLocations>>;

function checkUnique(state: Snapshot, next: Address, except?: string) {
  if (serviceStreet(next) && state.sites.some(p => p.id !== except && sameLocation(p, next))) {
    throw new LocationConflict("This service address is already listed. Edit the existing property instead.");
  }
}

export async function syncProfileAddress(tx: Tx, scope: Scope, patch: Partial<Address>, expected?: Address) {
  const state = await lockLocations(tx, scope);
  // Derive partial edits from the locked row. A fresh server read cannot stand in
  // for the values the user actually saw when opening the editor.
  const next = addressOf(state.customer);
  for (const key of addressFields) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value !== null && typeof value !== "string") throw new LocationConflict(refresh);
    next[key] = value?.trim() || null;
  }
  if (sameLocation(state.customer, next)) return {};
  if (!expected) {
    throw new LocationConflict("Address changes require a current Radar app. Refresh or update Radar and try again.");
  }
  if (!addressFields.every(key => expected[key] === null || typeof expected[key] === "string")
    || !sameLocation(expected, state.customer)) throw new LocationConflict(refresh);
  if (serviceStreet(state.customer) && !serviceStreet(next)) {
    throw new LocationConflict("Keep a street address for the primary service location.");
  }
  if (!state.sites.length) {
    if (serviceStreet(next)) {
      await tx.customerProperty.create({ data: { ...scope, ...primaryData(next) } });
    }
    return next;
  }
  // Preserve a pre-existing separate mailing address. Never move its data onto a site.
  if (!state.primary || state.separate || !serviceStreet(state.customer)) return next;
  checkUnique(state, next, state.primary.id);
  await tx.customerProperty.update({
    where: { id: state.primary.id, ...scope },
    data: { ...addressOf(next), latitude: null, longitude: null },
  });
  return next;
}

type SiteInput = Address & { name: string; isPrimary: boolean; latitude?: number; longitude?: number };

export async function addLocation(tx: Tx, scope: Scope, input: SiteInput, ensure = false) {
  const state = await lockLocations(tx, scope);
  if (ensure) {
    if (!serviceStreet(state.customer) || !sameLocation(state.customer, input)) throw new LocationConflict(refresh);
    if (state.sites.length) {
      if (state.sites.length !== 1 || !sameLocation(state.sites[0], input)) throw new LocationConflict(refresh);
      return tx.customerProperty.findFirstOrThrow({ where: { ...scope, id: state.sites[0].id } });
    }
    return tx.customerProperty.create({ data: { ...scope, ...primaryData(state.customer) } });
  }
  checkUnique(state, input);
  const different = state.addressOnly && !sameLocation(state.customer, input);
  if (different) {
    // Adding a second location must not displace a legacy address.
    await tx.customerProperty.create({ data: { ...scope, ...primaryData(state.customer) } });
  }
  const isPrimary = input.isPrimary || (!state.sites.length && !different);
  if (!isPrimary && state.sites.length === 1 && !state.sites[0].isPrimary) {
    // A previously implicit primary must stay primary when the list grows.
    await tx.customerProperty.update({ where: { ...scope, id: state.sites[0].id }, data: { isPrimary: true } });
  }
  if (isPrimary) {
    await tx.customerProperty.updateMany({ where: { ...scope, isPrimary: true }, data: { isPrimary: false } });
    if (!state.separate && serviceStreet(input) && !sameLocation(state.customer, input)) {
      await tx.customer.update({
        where: { id: scope.customerId, companyId: scope.companyId }, data: addressOf(input),
      });
    } else if (hasAddress(state.customer) && !state.separate && !serviceStreet(input)) {
      throw new LocationConflict("Provide a street address before making this property primary.");
    }
  }
  return tx.customerProperty.create({ data: { ...scope, ...input, isPrimary } });
}

export async function editLocation(tx: Tx, scope: Scope, id: string,
  changes: Partial<Address & { name: string; isPrimary: boolean; latitude: number | null; longitude: number | null }>,
  expected?: Address, expectedPrimary?: boolean,
) {
  const state = await lockLocations(tx, scope);
  const current = state.sites.find(p => p.id === id);
  if (!current || (expected && !sameLocation(expected, current))) throw new LocationConflict(refresh);
  if (expectedPrimary !== undefined && expectedPrimary !== current.isPrimary) throw new LocationConflict(refresh);
  const next = { ...current, ...changes };
  const changed = !sameLocation(current, next);
  const promoting = changes.isPrimary && !current.isPrimary;
  if (changed) checkUnique(state, next, id);
  if (promoting) {
    await tx.customerProperty.updateMany({ where: { ...scope, isPrimary: true }, data: { isPrimary: false } });
  }
  if (!state.separate && (promoting || (state.primary?.id === id && changed))) {
    if (!serviceStreet(next) && serviceStreet(state.customer)) {
      throw new LocationConflict("Keep a street address for the primary service location.");
    }
    if (serviceStreet(next)) {
      await tx.customer.update({ where: { id: scope.customerId, companyId: scope.companyId }, data: addressOf(next) });
    }
  }
  return tx.customerProperty.update({
    where: { id, ...scope },
    data: {
      ...changes,
      isPrimary: current.isPrimary || !!promoting,
      ...(changed ? { latitude: changes.latitude ?? null, longitude: changes.longitude ?? null } : {}),
    },
  });
}
