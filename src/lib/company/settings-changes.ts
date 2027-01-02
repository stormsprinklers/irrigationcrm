export function settingsChanges(original: object, next: object) {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) =>
    key !== "id" && Object.hasOwn(original, key) &&
    JSON.stringify(Reflect.get(original, key)) !== JSON.stringify(value)
  ));
}

export function settingsRequest<T extends {id: string}>(original: T, patch: Partial<T>) {
  const changes: Record<string, unknown> = settingsChanges(original, patch);
  const keys = Object.keys(changes);
  if (!keys.length) return null;
  // The server writes all three columns together when any palette field changes.
  const palette = ["brandPrimaryColor", "brandSecondaryColor", "brandPalette"];
  if (palette.some(key => keys.includes(key))) {
    for (const key of palette) {
      changes[key] = Object.hasOwn(patch, key) ? Reflect.get(patch, key) : Reflect.get(original, key);
    }
  }
  const expected = Object.fromEntries(Object.keys(changes).map(key => [key, Reflect.get(original, key)]));
  return { ...changes, _expected: expected, _company: original.id };
}
