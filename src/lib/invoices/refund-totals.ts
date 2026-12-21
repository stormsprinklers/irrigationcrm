export function refundTotals(total: number, payment: number, refund: number) {
  const cents = Math.round(refund * 100);
  return {
    total: (Math.round(total * 100) - cents) / 100,
    remainingAmount: (Math.round(payment * 100) - cents) / 100,
  };
}
