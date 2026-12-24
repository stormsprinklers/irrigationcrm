import test from "node:test";
import assert from "node:assert/strict";
import { campaignSms, overBudget, smsUnits, smsCost } from "../sms-budget";
import { smsDestination, permanentSmsCode, submitUnlessSuppressed } from "../../inbox/sms-policy";

test("reject malformed destinations and self sends before Twilio", () => {
  for (const bad of ["+80123456", "80841234", "8015550123 ext 4", "+441234567890", "", "8011111234"]) {
    assert.throws(() => smsDestination(bad), e => permanentSmsCode(e) === 21211);
  }
  assert.equal(smsDestination("(801) 555-0123"), "+18015550123");
  assert.throws(() => smsDestination("8015550123", "+18015550123"));
  assert.equal(permanentSmsCode({ code: "21610" }), 21610);
  assert.equal(permanentSmsCode({ code: 20429 }), null);
});

test("160 limit includes brand, separators and STOP, without duplication", () => {
  const room = 160 - campaignSms("Storm", "x").length + 1;
  assert.equal(overBudget("Storm", "x".repeat(room)), false);
  assert.equal(overBudget("Storm", "x".repeat(room + 1)), true);
  assert.equal(campaignSms("Storm", "Storm: Hello. Reply STOP"), "Storm: Hello. Reply STOP");
});

test("segment and price estimates account for GSM escapes and Unicode", () => {
  assert.equal(smsUnits("x".repeat(160)).segments, 1);
  assert.equal(smsUnits("x".repeat(159) + "^").segments, 2);
  assert.equal(smsUnits("😀".repeat(35)).segments, 1);
  assert.equal(smsUnits("😀".repeat(36)).segments, 2);
  assert.equal(smsCost(100), "$1.28 – $1.45");
});

test("a Twilio 21610 prevents the next queued send, and suppression lookup failures fail closed", async () => {
  let suppressed = false;
  let calls = 0;
  const send = () => submitUnlessSuppressed(
    async () => suppressed,
    async () => { suppressed = true; },
    async () => { calls++; throw { code: 21610 }; },
  );
  await assert.rejects(send(), e => permanentSmsCode(e) === 21610);
  assert.equal(suppressed, true);
  await assert.rejects(send(), /opted out/);
  await assert.rejects(submitUnlessSuppressed(
    async () => { throw new Error("offline"); },
    async () => {},
    async () => { calls++; },
  ), /offline/);
  assert.equal(calls, 1);
});
