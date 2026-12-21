export const terms = ["sprinkler repair", "sprinkler installation", "irrigation repair", "sprinkler winterization"] as const;
export const intents = ["City named", "Near me", "Broad"] as const;
export type Metric = { impressions: number; clicks: number; position: number };
export type Comparison = Record<string, Metric>;

export function ranges(end: string) {
  const day = new Date(end + "T00:00:00Z");
  const offset = (n: number) => new Date(day.getTime() - n * 86400000).toISOString().slice(0, 10);
  return [{ startDate: offset(27), endDate: end }, { startDate: offset(55), endDate: offset(28) }];
}

export function metricKey(city: string, term: string, intent: string, device: string) {
  return JSON.stringify([city, term, intent, device]);
}

// Query-only totals capture the best result across the whole domain for a named city.
// For unqualified queries, use the landing URL as a page label, never as visitor GPS.
export function compareRows(cities: string[], named: Record<string, unknown>[], pages: Record<string, unknown>[]) {
  const data: Comparison = {};
  const lookup = new Map<string, [string, string]>();
  const slugs = new Map<string, string>();
  for (const city of cities) {
    slugs.set(city.toLowerCase().replaceAll(" ", "-"), city);
    for (const term of terms) lookup.set(term + " " + city.toLowerCase(), [city, term]);
  }
  function collect(row: Record<string, unknown>, pageMode: boolean) {
    const [query, device, page] = row.keys as string[];
    if (device !== "MOBILE" && device !== "DESKTOP") return;
    const match = lookup.get(query);
    const city = pageMode ? slugs.get(page.match(/\/sprinkler-repair-installation\/([a-z-]+)\/?(?:[?#].*)?$/)?.[1] ?? "") : match?.[0];
    const term = pageMode ? terms.find(v => query === v || query === v + " near me") : match?.[1];
    if (!city || !term) return;
    const intent = !pageMode ? intents[0] : query === term ? intents[2] : intents[1];
    const key = metricKey(city, term, intent, device);
    const impressions = Number(row.impressions);
    if (!(impressions > 0)) return;
    const prev = data[key] ?? { impressions: 0, position: 0, clicks: 0 };
    const total = impressions + prev.impressions;
    data[key] = { impressions: total, clicks: prev.clicks + Number(row.clicks),
      position: (prev.impressions * prev.position + impressions * Number(row.position)) / total };
  }
  named.forEach(row => collect(row, false));
  pages.forEach(row => collect(row, true));
  return data;
}
