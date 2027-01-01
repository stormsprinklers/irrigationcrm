export const addressFields = ["address", "city", "state", "zip"] as const;
export type Address = Record<typeof addressFields[number], string | null>;
type Location = Address & { id: string; isPrimary: boolean };

export function addressOf({ address, city, state, zip }: Address): Address {
  return { address, city, state, zip };
}

function normalize(value: string | null) {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function sameLocation(a: Address, b: Address) {
  // Keep unit numbers, postal codes and punctuation. Never fuzzy-merge service records.
  return addressFields.every(key => normalize(a[key]) === normalize(b[key]));
}

export function hasAddress(a: Address) {
  return addressFields.some(key => normalize(a[key]));
}

export function serviceStreet(a: Address) {
  const street = normalize(a.address);
  return !!street && !/^p\.?\s*o\.?\s*box\b/.test(street);
}

export function primaryData(address: Address) {
  return { ...addressOf(address), name: "Primary", isPrimary: true };
}

// A single explicit primary wins. Never pick an arbitrary site from an ambiguous list.
export function serviceLocations<T extends Location>(customer: Address, sites: T[]) {
  const marked = sites.filter(p => p.isPrimary);
  const matches = sites.filter(p => serviceStreet(customer) && sameLocation(customer, p));
  const primary = marked.length === 1 ? marked[0] : sites.length === 1 ? sites[0]
    : matches.length === 1 ? matches[0] : null;
  const separate = hasAddress(customer) && (sites.length === 0
    ? !serviceStreet(customer)
    : !primary || !sameLocation(customer, primary));
  return {
    primary,
    separate,
    addressOnly: !sites.length && serviceStreet(customer),
    ordered: primary ? [primary, ...sites.filter(p => p.id !== primary.id)] : sites,
  };
}
