const operations = new Set([
  "payment.pipeline",
  "payment.cashNotice",
  "payment.paidNotice",
  "payment.booking",
  "payment.review",
  "payment.referral",
  "invoice.inbox",
  "receipt.inbox",
  "portal.contact",
  "email.attachment",
  "email.notice",
  "email.reply",
  "receipt.preview",
  "receipt.email",
  "portal.track",
  "portal.payLater",
  "portal.signature"
]);
const recent = new Map<string, { start: number; failures: number }>();

// Per-worker signal for log monitoring. Never attach provider exceptions or request data.
export function operationFailure(name: string) {
  const operation = operations.has(name) ? name : "unknown";
  const now = Date.now();
  let state = recent.get(operation);
  if (!state || now - state.start >= 60_000) {
    state = { start: now, failures: 0 };
    recent.set(operation, state);
  }
  const failures = ++state.failures;
  const event = failures === 3 ? "repeated_operation_failure" : "operation_failure";
  console.error(JSON.stringify({ event, operation, failures }));
}
