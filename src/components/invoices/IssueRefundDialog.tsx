"use client";

import { useDialogFocus } from "@/components/ui/useDialogFocus";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { InvoiceDTO } from "@/lib/invoices/types";

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

type RefundablePayment = {
  id: string;
  amount: number;
  method: string;
  paidAt: string;
  stripePaymentIntentId: string | null;
};

type Props = {
  invoiceId: string;
  invoiceNumber: string;
  customerName: string;
  open: boolean;
  onClose: () => void;
  onRefunded?: (invoice: InvoiceDTO) => void;
};

export function IssueRefundDialog({
  invoiceId,
  invoiceNumber,
  customerName,
  open,
  onClose,
  onRefunded,
}: Props) {
  const panel = useDialogFocus(open);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [payments, setPayments] = useState<RefundablePayment[]>([]);
  const [amountPaid, setAmountPaid] = useState(0);
  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");

  useEffect(() => {
    if (!open) return;

    const controller = new AbortController();
    setReason("");
    setPayments([]);
    setFailed(false);
    setUnconfirmed(false);
    setLoading(true);
    fetch(`/api/invoices/${invoiceId}`, { signal: controller.signal })
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((data: InvoiceDTO & { error?: string }) => {
        if (controller.signal.aborted) return;
        if (data.error || !Array.isArray(data.payments)) throw new Error();

        const refundable = data.payments.filter((payment) => !payment.refundedAt && payment.amount > 0);
        setPayments(
          refundable.map((payment) => ({
            id: payment.id,
            amount: payment.amount,
            method: payment.method,
            paidAt: payment.paidAt,
            stripePaymentIntentId: null,
          }))
        );
        setAmountPaid(data.amountPaid);
        const first = refundable[0];
        setPaymentId(first?.id ?? "");
        setAmount(first ? String(first.amount) : "");
        setReason("");
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, invoiceId, attempt]);

  const selectedPayment = payments.find((payment) => payment.id === paymentId);
  const maxRefund = selectedPayment?.amount ?? 0;

  function handlePaymentChange(nextPaymentId: string) {
    setPaymentId(nextPaymentId);
    const payment = payments.find((entry) => entry.id === nextPaymentId);
    setAmount(payment ? String(payment.amount) : "");
  }

  async function submitRefund(e: React.FormEvent) {
    e.preventDefault();
    if (submitting || unconfirmed) return;
    if (!paymentId) {
      toast.error("Select a payment to refund");
      return;
    }

    const refundAmount = Number(amount);
    if (!refundAmount || refundAmount <= 0) {
      toast.error("Enter a valid refund amount");
      return;
    }
    if (refundAmount > maxRefund + 0.001) {
      toast.error(`Refund cannot exceed ${formatCurrency(maxRefund)}`);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentId,
          amount: refundAmount, expectedAmount: maxRefund,
          reason: reason.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.status >= 500) throw new Error();
      if (!res.ok) {
        toast.error(data.error ?? "Refund failed");
        return;
      }

      if (!data.receiptSent) toast.warning("Refund recorded. Receipt was not emailed. Check the customer email and delivery settings. Do not refund again.");
      toast.success(`Refunded ${formatCurrency(data.refundAmount ?? refundAmount)} to ${customerName}`);
      onRefunded?.(data.invoice ?? data);
      onClose();
    } catch {
      setUnconfirmed(true);
      panel.current?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) return null;

  const selectClassName =
    "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
      <button
        type="button"
        className="absolute inset-0 bg-black/40"
        tabIndex={-1} aria-label="Close" disabled={submitting}
        onClick={onClose}
      />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="Issue refund" tabIndex={-1}
        onKeyDown={e => {
          if (e.key === "Escape" && !submitting && !e.defaultPrevented) { e.stopPropagation(); onClose(); }
        }}
        className="relative z-10 max-h-[92dvh] overflow-y-auto w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Issue refund</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Invoice {invoiceNumber} · {customerName}
            </p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="Close refund" disabled={submitting} onClick={onClose}>
            <X className="h-4 w-4" />
          </Button>
        </div>

        {loading ? (
          <p className="text-sm text-muted-foreground">Loading payments...</p>
        ) : failed ? (
          <Button type="button" onClick={() => retry(n => n + 1)}>Retry loading payments</Button>
        ) : payments.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              No refundable payments on this invoice.
              {amountPaid <= 0 ? " Nothing has been collected yet." : null}
            </p>
            <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
              Close
            </Button>
          </div>
        ) : (
          <form onSubmit={submitRefund} className="space-y-4">
            <div className="rounded-md border bg-muted/30 p-3 text-sm">
              <p>
                Collected: <strong>{formatCurrency(amountPaid)}</strong>
              </p>
            </div>

            {payments.length > 1 ? (
              <div className="space-y-1">
                <label className="text-sm font-medium" htmlFor="refund-payment">
                  Payment
                </label>
                <select
                  id="refund-payment"
                  value={paymentId}
                  onChange={(e) => handlePaymentChange(e.target.value)}
                  className={selectClassName}
                >
                  {payments.map((payment) => (
                    <option key={payment.id} value={payment.id}>
                      {formatCurrency(payment.amount)} · {payment.method} ·{" "}
                      {new Date(payment.paidAt).toLocaleDateString()}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="text-sm font-medium" htmlFor="refund-amount">
                Refund amount
              </label>
              <Input
                id="refund-amount"
                type="number"
                min="0.01"
                step="0.01"
                max={maxRefund}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                required
              />
              <p className="text-xs text-muted-foreground">
                Maximum refundable on this payment: {formatCurrency(maxRefund)}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-sm">This refund adds an equal discount. A receipt will be emailed to the customer.</p>
              <label className="text-sm font-medium" htmlFor="refund-reason">
                Reason for discount (required, staff only)
              </label>
              <Input
                id="refund-reason" required maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Service not completed"
              />
            </div>

            {selectedPayment?.method === "STRIPE" ? (
              <p className="text-xs text-muted-foreground">
                Stripe will return funds to the customer&apos;s original payment method.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                This payment was recorded as {selectedPayment?.method}. Issue the refund through your
                normal payout process and record it here.
              </p>
            )}

            {unconfirmed && <p role="alert">Refund status unknown. Check the invoice and processor before trying again.</p>}
            <div className="flex gap-2 pt-1">
              <Button type="submit" variant="destructive" disabled={unconfirmed || submitting || !reason.trim()}>
                {submitting ? "Processing..." : "Issue refund"}
              </Button>
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
