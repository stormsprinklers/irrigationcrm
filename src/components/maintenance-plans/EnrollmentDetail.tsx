"use client";
import {computePeriodAmount} from "@/lib/maintenance-plans/billing";

import { useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BILLING_FREQUENCY_LABELS,
  PLAN_VISIT_STATUS_LABELS,
  formatCurrency,
} from "@/lib/maintenance-plans/format";
import { computeCancellationFee } from "@/lib/maintenance-plans/billing";
import { latePaymentSummary } from "@/lib/maintenance-plans/late-payment";
import { LatePaymentAlert } from "@/components/maintenance-plans/LatePaymentAlert";
import { CustomerNameWithBadge } from "@/components/customers/CustomerNameWithBadge";
import type { EnrollmentDTO } from "@/lib/maintenance-plans/types";

const MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

type Props = {
  enrollment: EnrollmentDTO;
  onUpdated: (enrollment: EnrollmentDTO) => void;
};

export function EnrollmentDetail({ enrollment, onUpdated }: Props) {
  const [cancelReason, setCancelReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [acting, setActing] = useState(false);

  const [signer,setSigner]=useState("");
  const [consent,setConsent]=useState(false);
  async function acceptEnrollment() {
    setActing(true);
    try {
      const res = await fetch(`/api/maintenance-plans/enrollments/${enrollment.id}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({signer,consent}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "CARD_REQUIRED" && data.setupUrl) {
          toast.message("Card on file required", {
            description: "Add a card, then accept again to activate the plan.",
          });
          window.open(data.setupUrl as string, "_blank", "noopener,noreferrer");
          return;
        }
        toast.error(data.error ?? "Failed to activate enrollment");
        return;
      }
      onUpdated(data);
      toast.success("Enrollment activated");
    } finally {
      setActing(false);
    }
  }

  async function cancelEnrollment() {
    setActing(true);
    try {
      const res = await fetch(`/api/maintenance-plans/enrollments/${enrollment.id}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancellationReason: cancelReason || null }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toast.error(err.error ?? "Failed to cancel enrollment");
        return;
      }
      const data = await res.json();
      onUpdated(data);
      setShowCancel(false);
      setCancelReason("");
      if (data.cancellationFeeChargeError) {
        toast.message("Enrollment cancelled", {
          description: `Fee ${formatCurrency(Number(data.cancellationFeeCharged) || 0)} was not charged: ${data.cancellationFeeChargeError}`,
        });
      } else if (Number(data.cancellationFeeCharged) > 0) {
        toast.success(
          `Enrollment cancelled — charged ${formatCurrency(Number(data.cancellationFeeCharged))} cancellation fee`
        );
      } else {
        toast.success("Enrollment cancelled");
      }
    } finally {
      setActing(false);
    }
  }

  const previewCancellationFee = computeCancellationFee({
    basePrice: enrollment.template.basePrice,
    feeType: enrollment.template.cancellationFeeType,
    feeAmount: enrollment.template.cancellationFeeAmount,
    startDate: new Date(enrollment.startDate),
    paidPeriods: (enrollment.billingPeriods ?? [])
      .filter((p) => p.status === "PAID")
      .map((p) => ({
        periodStart: new Date(p.periodStart),
        amount: p.amount,
      })),
  });

  const canAccept = !enrollment.fieldCheckout && (enrollment.status === "DRAFT" || enrollment.status === "SENT");
  const canCancel =
    enrollment.status !== "CANCELLED" && enrollment.status !== "DRAFT";
  const canEditAddons = canAccept&&!enrollment.agreementSignedAt;
  const late = latePaymentSummary(enrollment.billingPeriods ?? []);

  async function removeAddon(addonId: string) {
    setActing(true);
    try {
      const nextIds = enrollment.selectedAddonIds.filter((id) => id !== addonId);
      const res = await fetch(`/api/maintenance-plans/enrollments/${enrollment.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedAddonIds: nextIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Failed to remove add-on");
        return;
      }
      onUpdated(data);
      toast.success("Add-on removed");
    } finally {
      setActing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{enrollment.template.name}</h1>
          <p className="text-muted-foreground">
            <Link
              href={`/customers/${enrollment.customer.id}?tab=maintenance`}
              className="text-primary hover:underline"
            >
              <CustomerNameWithBadge
                name={enrollment.customer.name}
                doNotService={enrollment.customer.doNotService}
              />
            </Link>{" "}
            · {enrollment.property.name}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="outline">{enrollment.status.replace(/_/g, " ")}</Badge>
          {enrollment.fieldCheckout && enrollment.status === "DRAFT" && <Badge>Awaiting field checkout</Badge>}
          {canAccept && (
            <div className="max-w-lg space-y-3 rounded-lg border p-4 text-sm">
              <strong>{enrollment.template.name} · {enrollment.zoneCount??"—"} zones · {formatCurrency(computePeriodAmount(enrollment.template.basePrice+enrollment.selectedAddons.reduce((s,a)=>s+a.price,0),enrollment.billingFrequency,enrollment.template.durationYears))} · {enrollment.billingFrequency.toLowerCase().replaceAll("_"," ")}</strong>
              <p>{enrollment.autoRenew?"Renews automatically":"Does not renew automatically"} · Starts {new Date(enrollment.startDate).toLocaleDateString()}</p>
              <p className="whitespace-pre-wrap">{enrollment.template.termsText}</p>
              {enrollment.agreementSignedAt?<p>Agreement signed · {enrollment.agreementSigner}</p>:<>
                <label>Customer signature<input className="block w-full rounded border p-2" placeholder="Type full name" value={signer} onChange={e=>setSigner(e.target.value)}/></label>
                <label className="block"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I agree to the plan terms and authorize payments to my saved card.</label>
              </>}
            <Button onClick={acceptEnrollment} disabled={acting||(!enrollment.agreementSignedAt&&(!consent||!signer.trim()))}>
              Accept & activate
            </Button></div>
          )}
          {canCancel && (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setShowCancel(true)}
              disabled={acting}
            >
              Cancel plan
            </Button>
          )}
        </div>
      </div>

      {late.count > 0 ? (
        <LatePaymentAlert
          title="Late on payment"
          amount={late.total}
          description={
            late.count === 1
              ? `Billing was due ${format(new Date(late.periods[0].dueDate), "MMM d, yyyy")}.`
              : `${late.count} billing periods are overdue or failed.`
          }
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Billing</p>
            <p className="font-medium">{BILLING_FREQUENCY_LABELS[enrollment.billingFrequency]}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Start date</p>
            <p className="font-medium">{format(new Date(enrollment.startDate), "MMM d, yyyy")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Next billing</p>
            <p className="font-medium">
              {enrollment.nextBillingDate
                ? format(new Date(enrollment.nextBillingDate), "MMM d, yyyy")
                : "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <p className="text-xs text-muted-foreground">Annual price</p>
            <p className="font-medium">{formatCurrency(enrollment.template.basePrice)}</p>
          </CardContent>
        </Card>
      </div>

      {enrollment.agreementSignedAt&&!canAccept&&<details className="rounded-lg border p-4 text-sm">
        <summary>Signed agreement · {new Date(enrollment.agreementSignedAt).toLocaleDateString()}</summary>
        <p>{enrollment.agreementSigner}</p>
        <p>{formatCurrency(enrollment.paymentAmount??0)} · {BILLING_FREQUENCY_LABELS[enrollment.billingFrequency]}</p>
        <p className="whitespace-pre-wrap">{enrollment.template.termsText}</p>
      </details>}
      {(enrollment.selectedAddons?.length > 0 || canEditAddons) && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add-ons</CardTitle>
          </CardHeader>
          <CardContent>
            {enrollment.selectedAddons?.length ? (
              <ul className="space-y-2">
                {enrollment.selectedAddons.map((addon) => (
                  <li
                    key={addon.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-sm"
                  >
                    <div>
                      <p className="font-medium">{addon.name}</p>
                      {addon.description ? (
                        <p className="text-xs text-muted-foreground">{addon.description}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">+{formatCurrency(addon.price)}</span>
                      {canEditAddons ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={acting}
                          onClick={() => void removeAddon(addon.id)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">No add-ons on this enrollment.</p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Visit timeline</CardTitle>
        </CardHeader>
        <CardContent>
          {!enrollment.planVisits?.length ? (
            <p className="text-sm text-muted-foreground">
              Visits will appear after the plan is activated.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Visit</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Scheduled</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {enrollment.planVisits.map((pv) => (
                  <TableRow key={pv.id}>
                    <TableCell>{pv.visitTemplate?.visitTitle ?? "Maintenance visit"}</TableCell>
                    <TableCell>
                      {MONTHS[pv.dueMonth - 1]} {pv.dueYear}
                    </TableCell>
                    <TableCell>
                      <Badge variant={pv.status === "OVERDUE" ? "destructive" : "outline"}>
                        {PLAN_VISIT_STATUS_LABELS[pv.status] ?? pv.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {pv.visit ? (
                        <Link href={`/visits/${pv.visit.id}`} className="text-primary hover:underline">
                          {format(new Date(pv.visit.startAt), "MMM d, yyyy")}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Billing history</CardTitle>
        </CardHeader>
        <CardContent>
          {!enrollment.billingPeriods?.length ? (
            <p className="text-sm text-muted-foreground">No billing periods yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Period</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {enrollment.billingPeriods.map((bp) => {
                  const periodLate = late.periods.some((p) => p.id === bp.id);
                  return (
                  <TableRow
                    key={bp.id}
                    className={periodLate ? "bg-red-50/80 dark:bg-red-950/20" : undefined}
                  >
                    <TableCell>
                      {format(new Date(bp.periodStart), "MMM d")} –{" "}
                      {format(new Date(bp.periodEnd), "MMM d, yyyy")}
                    </TableCell>
                    <TableCell>{format(new Date(bp.dueDate), "MMM d, yyyy")}</TableCell>
                    <TableCell>{formatCurrency(bp.amount)}</TableCell>
                    <TableCell>
                      <Badge variant={periodLate ? "destructive" : "outline"}>
                        {periodLate && bp.status === "FAILED"
                          ? "FAILED"
                          : periodLate
                            ? "PAST DUE"
                            : bp.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {showCancel && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close"
            onClick={() => !acting && setShowCancel(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Cancel enrollment</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  This will cancel {enrollment.template.name} for {enrollment.customer.name}. Pending
                  billing periods will be closed out.
                  {previewCancellationFee > 0 ? (
                    <>
                      {" "}
                      Estimated cancellation fee:{" "}
                      <span className="font-medium text-foreground">
                        {formatCurrency(previewCancellationFee)}
                      </span>
                      {enrollment.template.cancellationFeeType === "REMAINDER_OF_YEAR"
                        ? " (remainder of this plan year)."
                        : "."}{" "}
                      The card on file will be charged when you confirm.
                    </>
                  ) : enrollment.template.cancellationFeeType === "REMAINDER_OF_YEAR" ? (
                    <> No remaining year balance to charge.</>
                  ) : null}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={acting}
                onClick={() => setShowCancel(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-sm font-medium">Reason (optional)</label>
                <Input
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Customer requested cancellation"
                  disabled={acting}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" onClick={cancelEnrollment} disabled={acting}>
                  {acting ? "Cancelling..." : "Confirm cancellation"}
                </Button>
                <Button variant="outline" onClick={() => setShowCancel(false)} disabled={acting}>
                  Keep plan
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
