import test from "node:test";
import assert from "node:assert/strict";
import { isMarketingOptedOut, marketingConsentLabel } from "../opt-out";
import {
  appendMarketingUnsubscribeText,
  appendPlainUnsubscribeText,
  oneClickUnsubscribeHeaders,
  prefsAllOptedOut,
} from "../unsubscribe";
import {
  isExactSmsStart,
  isExactSmsStop,
  marketingSmsStartReply,
  marketingSmsStopReply,
} from "../../inbox/sms-opt-keywords";

test("marketingConsentLabel is opted in unless explicitly opted out", () => {
  assert.equal(marketingConsentLabel(false), "Opted in");
  assert.equal(marketingConsentLabel(undefined), "Opted in");
  assert.equal(marketingConsentLabel(true), "Opted out");
});

test("isMarketingOptedOut is only true for explicit opt-out", () => {
  assert.equal(isMarketingOptedOut(true), true);
  assert.equal(isMarketingOptedOut(false), false);
  assert.equal(isMarketingOptedOut(undefined), false);
});

test("prefsAllOptedOut requires every channel off", () => {
  assert.equal(
    prefsAllOptedOut({
      marketingEmailOptOut: false,
      marketingSmsOptOut: true,
      appointmentReminderEmailOptOut: true,
      appointmentReminderSmsOptOut: true,
    }),
    false
  );
  assert.equal(
    prefsAllOptedOut({
      marketingEmailOptOut: true,
      marketingSmsOptOut: true,
      appointmentReminderEmailOptOut: true,
      appointmentReminderSmsOptOut: true,
    }),
    true
  );
});

test("SMS opt-out phrases and explicit START are recognized", () => {
  assert.equal(isExactSmsStop("stop"), true);
  assert.equal(isExactSmsStop("STOP"), true);
  assert.equal(isExactSmsStop(" stop "), true);
  assert.equal(isExactSmsStop("stop please"), true);
  assert.equal(isExactSmsStop("please stop"), true);
  for (const word of ["STOPALL", "cancel", "end", "Quit", "unsubscribe", "revoke", "optout", "opt out", "remove me"]) assert.ok(isExactSmsStop(word));
  assert.equal(isExactSmsStop("Please stop by tomorrow"), false);
  assert.equal(isExactSmsStart("start"), true);
  assert.equal(isExactSmsStart("START"), true);
  assert.equal(isExactSmsStart("start again"), false);
});

test("STOP and START auto-replies use the company-branded confirmation copy", () => {
  assert.equal(
    marketingSmsStopReply("Storm Sprinklers"),
    "Storm Sprinklers: You have unsubscribed and will no longer receive messages, including appointment reminders. Reply START at any time to resubscribe."
  );
  assert.equal(
    marketingSmsStartReply("Storm Sprinklers"),
    "Storm Sprinklers: You have resubscribed and will receive messages, including appointment reminders. Reply STOP at any time to unsubscribe."
  );
});

test("appendPlainUnsubscribeText adds a working unsubscribe URL", () => {
  const out = appendPlainUnsubscribeText("Hi there", "https://example.com/unsub?token=abc");
  assert.match(out, /Unsubscribe: https:\/\/example.com\/unsub\?token=abc/);
  assert.doesNotMatch(out, /marketing message/);
});

test("oneClickUnsubscribeHeaders builds the RFC 8058 Gmail headers", () => {
  const url = "https://crm.example.com/api/marketing/unsubscribe?token=signed-token";
  assert.deepEqual(oneClickUnsubscribeHeaders(url), {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  });
});

test("appendMarketingUnsubscribeText keeps the designed-email footer", () => {
  const out = appendMarketingUnsubscribeText("Hi there", "https://example.com/unsub?token=abc");
  assert.match(out, /Unsubscribe from marketing emails: https:\/\/example.com\/unsub\?token=abc/);
});
