import test from "node:test";
import assert from "node:assert/strict";
import { hoursByEmployee } from "./hours-by-employee";

test("split shifts add across the range and employees with the same name stay separate", () => {
  const shift = { userId:"a", userName:"Taylor", clockInAt:"2026-12-01T08:00:00", durationHours:4 };
  const grid = hoursByEmployee([shift,
    {...shift,clockInAt:"2026-12-01T13:00:00",durationHours:3.5},
    {...shift,userId:"b",durationHours:6},
    {...shift,clockInAt:"2026-12-02T09:00:00",durationHours:8.25}]);
  assert.equal(grid.columns.length,2);
  assert.equal(grid.days.get("2026-12-01")?.get("a"),7.5);
  assert.equal(grid.totals.get("a"),15.75);
  assert.equal(grid.totals.get("b"),6);
});
