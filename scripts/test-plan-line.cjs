const test = require("node:test");
const assert = require("node:assert/strict");
const React = globalThis.React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { PlanRow, PlanTotal } = require("../src/components/estimates/PlanLine.tsx");

for (const [frequency, period] of Object.entries({
  MONTHLY: "/mo", QUARTERLY: "/quarter", ANNUAL: "/yr", MULTI_YEAR_UPFRONT: "",
})) {
  test(`estimate row and total show the saved ${frequency} payment`, () => {
    const plan = { name: "Seasonal", amount: 29.99, zones: 8, frequency };
    const render = component => renderToStaticMarkup(React.createElement(component, { plan }));
    const row = render(PlanRow);
    const total = render(PlanTotal);
    assert.match(row, /Seasonal/);
    assert.ok(row.includes(period ? "Recurring" : "Upfront"));
    assert.ok(total.includes(period ? "Recurring total" : "Upfront plan total"));
    for (const html of [row, total]) assert.ok(html.includes(`$29.99${period}</span>`));
  });
}
