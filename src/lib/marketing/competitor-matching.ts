type JsonObject = Record<string, unknown>;

const BUSINESS_NAME_STOP_WORDS = new Set([
  "and",
  "company",
  "co",
  "inc",
  "llc",
  "ltd",
  "the",
]);

function stringValue(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function normalizeBusinessDomain(value: unknown) {
  const raw = stringValue(value);
  if (!raw) return null;
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
      .hostname
      .toLowerCase()
      .replace(/^www\./, "");
  } catch {
    return raw
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0] || null;
  }
}

function nameTokens(value: unknown) {
  const normalized = (stringValue(value) ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return normalized
    .split(/\s+/)
    .filter((token) => token.length > 1 && !BUSINESS_NAME_STOP_WORDS.has(token));
}

export function businessNameSimilarity(expected: string, candidate: unknown) {
  const expectedTokens = nameTokens(expected);
  const candidateTokens = nameTokens(candidate);
  if (!expectedTokens.length || !candidateTokens.length) return 0;
  const expectedSet = new Set(expectedTokens);
  const candidateSet = new Set(candidateTokens);
  const shared = [...expectedSet].filter((token) => candidateSet.has(token)).length;
  const expectedCoverage = shared / expectedSet.size;
  const candidateCoverage = shared / candidateSet.size;
  const union = new Set([...expectedSet, ...candidateSet]).size;
  const jaccard = union ? shared / union : 0;

  if (expectedCoverage === 1 && candidateCoverage === 1) return 1;
  if (expectedCoverage === 1) return Math.max(0.88, 0.7 * expectedCoverage + 0.3 * jaccard);
  return 0.65 * expectedCoverage + 0.2 * candidateCoverage + 0.15 * jaccard;
}

function candidateDomain(item: JsonObject) {
  return normalizeBusinessDomain(item.domain) ?? normalizeBusinessDomain(item.url);
}

export type CompetitorCandidateMatch = {
  item: JsonObject;
  score: number;
  nameSimilarity: number;
  domainMatch: boolean;
};

export function rankCompetitorCandidates(
  items: JsonObject[],
  input: { name: string; domain?: string | null }
) {
  const expectedDomain = normalizeBusinessDomain(input.domain);
  return items
    .map((item, index): CompetitorCandidateMatch | null => {
      const placeId = stringValue(item.place_id);
      const cid = stringValue(item.cid);
      if (!placeId && !cid) return null;
      const nameSimilarity = businessNameSimilarity(input.name, item.title);
      const domain = candidateDomain(item);
      const domainMatch = Boolean(expectedDomain && domain && expectedDomain === domain);
      if (!domainMatch && nameSimilarity < 0.58) return null;
      const rank = Number(item.rank_group ?? item.rank_absolute ?? index + 1);
      const rankBonus = Number.isFinite(rank) && rank > 0 ? Math.min(0.08, 0.08 / rank) : 0;
      return {
        item,
        nameSimilarity,
        domainMatch,
        score: (domainMatch ? 2 : 0) + nameSimilarity + rankBonus,
      };
    })
    .filter((match): match is CompetitorCandidateMatch => match !== null)
    .sort((left, right) => right.score - left.score);
}

export function findCompetitorLocations(items: JsonObject[], input: { name: string; domain?: string | null }) {
  const domain = normalizeBusinessDomain(input.domain);
  const seen = new Set<string>();
  return rankCompetitorCandidates(items, input).flatMap((match) => {
    const website = candidateDomain(match.item);
    if (!match.domainMatch && (match.nameSimilarity < 0.88 || (domain && website && domain !== website))) return [];
    const keys = businessLocationKeys(match.item);
    const duplicate = keys.some((key) => seen.has(key));
    for (const key of keys) seen.add(key);
    return duplicate ? [] : [match.item];
  });
}

export function businessLocationKeys(item: { place_id?: unknown; placeId?: unknown; cid?: unknown }) {
  const placeId = stringValue(item.place_id ?? item.placeId);
  const cid = stringValue(item.cid);
  return [placeId && `place:${placeId}`, cid && `cid:${cid}`].filter((key): key is string => Boolean(key));
}
