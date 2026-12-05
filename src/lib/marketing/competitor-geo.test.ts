import assert from "node:assert/strict";
import test from "node:test";
import {
  generateTerritoryGrid,
  haversineMiles,
  simulateIncrementalCoverage,
  topThreeProbabilityByDistance,
} from "./competitor-geo";

test("haversine distance is expressed in miles", () => {
  const distance = haversineMiles(
    { latitude: 40.3908, longitude: -111.8508 },
    { latitude: 40.4053, longitude: -111.8508 }
  );
  assert.ok(distance > 0.95 && distance < 1.05);
});

test("territory grid uses approximately two-mile spacing inside the hull by default", () => {
  const grid = generateTerritoryGrid([
    { latitude: 40.35, longitude: -111.9 },
    { latitude: 40.35, longitude: -111.8 },
    { latitude: 40.45, longitude: -111.8 },
    { latitude: 40.45, longitude: -111.9 },
  ]);
  assert.ok(grid.length > 8);
  assert.ok(grid.length < 30);
});

test("distance curve reports observed top-three rates", () => {
  const curve = topThreeProbabilityByDistance([
    { distanceMiles: 0.4, rank: 1 },
    { distanceMiles: 0.8, rank: 4 },
    { distanceMiles: 2, rank: 3 },
  ]);
  assert.equal(curve[0].probability, 0.5);
  assert.equal(curve[1].probability, 1);
  assert.equal(curve[0].observations, 2);
});

test("placement simulation counts newly covered square-mile cells", () => {
  const curve = topThreeProbabilityByDistance([
    { distanceMiles: 0.2, rank: 1 },
    { distanceMiles: 2, rank: 6 },
  ]);
  const result = simulateIncrementalCoverage({
    grid: [
      { latitude: 40, longitude: -111 },
      { latitude: 40.0145, longitude: -111 },
    ],
    currentLocations: [],
    proposedLocation: { latitude: 40, longitude: -111 },
    curve,
    spacingMiles: 2,
  });
  assert.equal(result.incrementalCovered, 1);
  assert.equal(result.incrementalSquareMiles, 4);
  assert.deepEqual(result.points.map((point) => point.coverage), ["added", "below-threshold"]);
  assert.equal(result.observations, 2);
});
