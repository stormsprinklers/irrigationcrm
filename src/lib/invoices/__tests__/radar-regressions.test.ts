import assert from "node:assert/strict";
import { refundTotals } from "../refund-totals";
import test from "node:test";
import { approvalLocked, approvedOption } from "../../estimates/approval-option";
import { holidayVisitPlan } from "../../holiday-lighting/visit-plan";
import { buildHolidayStrandMap } from "../../holiday-lighting/strand-map";

test("credits reduce price and payment equally", () => {
  for (const [total, refund, net] of [[297.87,100,197.87],[198.64,100,98.64],[209.47,75,134.47]]) {
    assert.deepEqual(refundTotals(total,total,refund), {total:net,remainingAmount:net});
  }
});

test("signed estimates cannot guess between options", () => {
  const options = [{id:"a"}, {id:"b"}];
  assert.equal(approvalLocked({status:"SENT", signedAt:"today"}), true);
  assert.equal(approvalLocked({status:"DRAFT"}), false);
  assert.equal(approvedOption({options, selectedOptionId:null}), undefined);
  assert.equal(approvedOption({options, selectedOptionId:"b"}), "b");
  assert.equal(approvedOption({options, selectedOptionId:"missing"}), undefined);
});

test("manual footage survives without fabricated coordinates", () => {
  const map = buildHolidayStrandMap({
    measurements: {segments:[{id:"roof", label:"Roof", lengthFt:115, path:[]}], placements:[]},
    selections: {defaultLightStyleKey:"C9"}, catalog:{lightStyles:[]}, pricedLines:[]
  } as unknown as Parameters<typeof buildHolidayStrandMap>[0]);
  assert.equal(map.features[0].lengthFt,115);
  assert.deepEqual(map.features[0].paths,[]);
});

test("approved option carries its own preview", () => {
  const raw = {source:"holiday-lighting-quote",previewImageUrl:"a",options:[{letter:"B",billedLengthFt:175}]};
  assert.equal(holidayVisitPlan(raw,"B")?.previewImageUrl,undefined);
  assert.equal(holidayVisitPlan({...raw,options:[{letter:"B",previewImageUrl:"b"}]},"B")?.previewImageUrl,"b");
});
