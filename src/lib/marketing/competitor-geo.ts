export type GeoPoint = { latitude: number; longitude: number; label?: string };
export type CoveragePoint = GeoPoint & { coverage: "current" | "added" | "below-threshold" };

const EARTH_RADIUS_MILES = 3958.7613;

export function haversineMiles(a: GeoPoint, b: GeoPoint) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLat = radians(b.latitude - a.latitude);
  const deltaLng = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const value =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLng / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(value));
}

function cross(origin: GeoPoint, a: GeoPoint, b: GeoPoint) {
  return (
    (a.longitude - origin.longitude) * (b.latitude - origin.latitude) -
    (a.latitude - origin.latitude) * (b.longitude - origin.longitude)
  );
}

export function convexHull(points: GeoPoint[]) {
  const sorted = [...points].sort(
    (a, b) => a.longitude - b.longitude || a.latitude - b.latitude
  );
  if (sorted.length <= 2) return sorted;
  const lower: GeoPoint[] = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower.at(-2)!, lower.at(-1)!, point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: GeoPoint[] = [];
  for (const point of [...sorted].reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2)!, upper.at(-1)!, point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

function pointInsidePolygon(point: GeoPoint, polygon: GeoPoint[]) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    const intersects =
      a.latitude > point.latitude !== b.latitude > point.latitude &&
      point.longitude <
        ((b.longitude - a.longitude) * (point.latitude - a.latitude)) /
          (b.latitude - a.latitude) +
          a.longitude;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** Generates an approximately two-mile grid inside the territory hull by default. */
export function generateTerritoryGrid(sourcePoints: GeoPoint[], spacingMiles = 2, cap = 2500) {
  if (!sourcePoints.length) return [];
  const hull = convexHull(sourcePoints);
  if (hull.length < 3) {
    const center = sourcePoints[0];
    return generateCircleGrid(center, 5, spacingMiles, cap);
  }
  const minLat = Math.min(...hull.map((point) => point.latitude));
  const maxLat = Math.max(...hull.map((point) => point.latitude));
  const minLng = Math.min(...hull.map((point) => point.longitude));
  const maxLng = Math.max(...hull.map((point) => point.longitude));
  const midpointLat = (minLat + maxLat) / 2;
  const latStep = spacingMiles / 69;
  const lngStep = spacingMiles / (69 * Math.cos((midpointLat * Math.PI) / 180));
  const grid: GeoPoint[] = [];
  for (let lat = minLat; lat <= maxLat + latStep / 2; lat += latStep) {
    for (let lng = minLng; lng <= maxLng + lngStep / 2; lng += lngStep) {
      const candidate = { latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) };
      if (pointInsidePolygon(candidate, hull)) grid.push(candidate);
      if (grid.length >= cap) return grid;
    }
  }
  return grid;
}

function generateCircleGrid(center: GeoPoint, radiusMiles: number, spacingMiles: number, cap: number) {
  const points: GeoPoint[] = [];
  const latStep = spacingMiles / 69;
  const lngStep = spacingMiles / (69 * Math.cos((center.latitude * Math.PI) / 180));
  for (let lat = center.latitude - radiusMiles / 69; lat <= center.latitude + radiusMiles / 69; lat += latStep) {
    for (let lng = center.longitude - radiusMiles / 69; lng <= center.longitude + radiusMiles / 69; lng += lngStep) {
      const candidate = { latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) };
      if (haversineMiles(center, candidate) <= radiusMiles) points.push(candidate);
      if (points.length >= cap) return points;
    }
  }
  return points;
}

export const DISTANCE_BUCKETS = [
  { label: "0–1 mi", min: 0, max: 1 },
  { label: "1–3 mi", min: 1, max: 3 },
  { label: "3–5 mi", min: 3, max: 5 },
  { label: "5–10 mi", min: 5, max: 10 },
  { label: "10–15 mi", min: 10, max: 15 },
  { label: "15+ mi", min: 15, max: Number.POSITIVE_INFINITY },
] as const;

export function topThreeProbabilityByDistance(
  observations: Array<{ distanceMiles: number; rank: number | null }>
) {
  return DISTANCE_BUCKETS.map((bucket) => {
    const matches = observations.filter(
      (item) => item.distanceMiles >= bucket.min && item.distanceMiles < bucket.max
    );
    const topThree = matches.filter((item) => item.rank !== null && item.rank <= 3).length;
    return {
      label: bucket.label,
      observations: matches.length,
      topThree,
      probability: matches.length ? topThree / matches.length : null,
    };
  });
}

function estimatedProbability(distance: number, curve: ReturnType<typeof topThreeProbabilityByDistance>) {
  const index = DISTANCE_BUCKETS.findIndex((bucket) => distance >= bucket.min && distance < bucket.max);
  const direct = curve[index]?.probability;
  if (direct !== null && direct !== undefined) return direct;
  const observed = curve.filter((row) => row.probability !== null);
  return observed.length
    ? observed.reduce((sum, row) => sum + (row.probability ?? 0), 0) / observed.length
    : Math.max(0.05, 0.8 * Math.exp(-distance / 6));
}

export function simulateIncrementalCoverage(input: {
  grid: GeoPoint[];
  currentLocations: GeoPoint[];
  proposedLocation: GeoPoint;
  curve: ReturnType<typeof topThreeProbabilityByDistance>;
  threshold?: number;
  spacingMiles?: number;
}) {
  const threshold = input.threshold ?? 0.5;
  const spacingMiles = input.spacingMiles ?? 1;
  let baselineCovered = 0;
  let proposedCovered = 0;
  let incrementalCovered = 0;
  let totalProbabilityLift = 0;
  const points = input.grid.map((point): CoveragePoint => {
    const baseline = input.currentLocations.length
      ? Math.max(
          ...input.currentLocations.map((location) =>
            estimatedProbability(haversineMiles(point, location), input.curve)
          )
        )
      : 0;
    const candidate = estimatedProbability(
      haversineMiles(point, input.proposedLocation),
      input.curve
    );
    const combined = Math.max(baseline, candidate);
    if (baseline >= threshold) baselineCovered += 1;
    if (combined >= threshold) proposedCovered += 1;
    if (baseline < threshold && combined >= threshold) incrementalCovered += 1;
    totalProbabilityLift += combined - baseline;
    return {
      ...point,
      coverage: baseline >= threshold ? "current" : combined >= threshold ? "added" : "below-threshold",
    };
  });
  return {
    points,
    threshold,
    observations: input.curve.reduce((sum, row) => sum + row.observations, 0),
    gridPoints: input.grid.length,
    baselineCovered,
    proposedCovered,
    incrementalCovered,
    incrementalSquareMiles: incrementalCovered * spacingMiles ** 2,
    meanProbabilityLift: input.grid.length ? totalProbabilityLift / input.grid.length : 0,
  };
}
