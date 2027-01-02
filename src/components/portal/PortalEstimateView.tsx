"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import { CheckCircle2, Mail, Map, MessageSquare, Phone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "sonner";
import { absolutePublicBlobUrl, blobProxyUrl } from "@/lib/blob/urls";
import { EstimateOptionPresentCards, defaultPresentOptionId } from "@/components/estimates/EstimateOptionPresentCards";
import { DesignZoneViewer } from "@/components/design/DesignZoneViewer";
import { PortalShell } from "./PortalShell";
import { EstimateVslGate } from "./EstimateVslGate";
import { HolidaySubscriptionAgreementDialog } from "@/components/holiday-lighting/HolidaySubscriptionAgreementDialog";
import { HolidayCustomerPlanDialog } from "@/components/holiday-lighting/HolidayCustomerPlanDialog";
import type { HolidayCustomerPlan } from "@/lib/holiday-lighting/strand-map";
import type { HolidaySubscriptionAgreementData } from "@/lib/holiday-lighting/subscription-agreement";
import { formatPhoneDisplay } from "@/lib/inbox/phone";
import { hasPermanentLightingOption } from "@/lib/estimates/permanent-lighting";
import { isEstimateCheckoutReturn } from "@/lib/portal/estimate-vsl";
import {
  calculateHolidayLeaseCommitmentPricing,
  holidayLeaseCommitmentDiscount,
  isHolidayLeaseCommitmentDiscount,
  parseHolidayLeaseCommitmentYears,
  withHolidayLeaseCommitmentDescription,
  type HolidayLeaseCommitmentYears,
} from "@/lib/holiday-lighting/lease-commitment";

type LineItem = {
  sku?:string;imageUrl?:string;
  optionId?: string | null;
  name: string;
  description: string | null;
  quantity: number;
  unitPrice: number;
  unit?: string;
  total: number;
  itemType?: string;
};

type Discount = {
  optionId?: string | null;
  label: string | null;
  type: "PERCENT" | "FIXED" | string;
  amount: number;
};

type Estimate = {
  id: string;
  estimateNumber: string | null;
  publicToken: string;
  status: string;
  selectedOptionId: string | null;
  total: number;
  subtotal: number;
  discountTotal: number;
  expiresAt: string | null;
  planOffer?:{name:string;zones:number;frequency:string;amount:number;terms:string;version:string;autoRenew:boolean;years:number|null}|null;
  signedAt: string | null;
  depositRequired: boolean;
  depositType: string | null;
  depositAmount: number | null;
  depositThreshold: number;
  depositPaidAt?: string | null;
  needsScheduling?: boolean;
  hasDesign: boolean;
  hasHolidayLighting?: boolean;
  holidayRecurringService?: boolean;
  holidayPreviewImageUrl?: string | null;
  holidayPreviewDisclaimer?: string | null;
  premiumOptionTotal: number | null;
  warrantyText?: string | null;
  options: Array<{
    id: string;
    letter?: string | null;
    label: string;
    displayNumber: string;
    description: string | null;
    photoUrl: string | null;
    declinedAt?: string | null;
    sortOrder?: number;
    popular?: boolean;
    pricingMode?: string | null;
    recurringYearlyService?: boolean;
    cancellationFee?: number;
    holidayPlan?: HolidayCustomerPlan | null;
    subscriptionAgreement?: HolidaySubscriptionAgreementData | null;
    leaseContractYears?: HolidayLeaseCommitmentYears | null;
    subtotal: number;
    discountTotal: number;
    total: number;
  }>;
  lineItems: LineItem[];
  discounts?: Discount[];
  visit?: {
    id: string;
    title: string;
    startAt: string | null;
    endAt: string | null;
    technician: { name: string; photoUrl: string | null; title: string | null } | null;
  } | null;
};

type CompanyBranding = {
  name: string;
  emailLogoUrl: string | null;
  phone?: string | null;
  supportEmail?: string | null;
  estimateWarrantyText?: string | null;
  financingUrl?: string | null;
  termsOfServiceUrl?: string | null;
  privacyPolicyUrl?: string | null;
  features: Record<string, boolean>;
};

type VslGate = {
  videoUrl: string;
  waitSeconds: number;
  gateToken: string;
  canSkipImmediately: boolean;
};

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function LegalDocLink({ href, children }: { href?: string | null; children: string }) {
  if (href?.trim()) {
    return (
      <a
        href={href.trim()}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-[#4C9BC8] underline underline-offset-2"
      >
        {children}
      </a>
    );
  }
  return <span className="font-medium">{children}</span>;
}

function techPhotoSrc(photoUrl: string | null | undefined) {
  if (!photoUrl) return null;
  return absolutePublicBlobUrl(photoUrl) ?? blobProxyUrl(photoUrl) ?? photoUrl;
}

export function PortalEstimateView({
  slug,
  token,
  preview = false,
  previewToken,
}: {
  slug: string;
  token: string;
  preview?: boolean;
  previewToken?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hasInk = useRef(false);
  const [company, setCompany] = useState<CompanyBranding | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [staffPreview, setStaffPreview] = useState(false);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [vslGate, setVslGate] = useState<VslGate | null>(null);
  const [vslRefresh, setVslRefresh] = useState(0);
  const [designSnapshot, setDesignSnapshot] = useState<Record<string, unknown> | null>(null);
  const [selectedTier, setSelectedTier] = useState<"STANDARD" | "PREMIUM">("STANDARD");
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [leaseCommitmentYears, setLeaseCommitmentYears] = useState<
    Record<string, HolidayLeaseCommitmentYears>
  >({});
  const [drawing, setDrawing] = useState(false);
  const [pageLoading, setPageLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [payLaterLoading, setPayLaterLoading] = useState(false);
  const [paymentReady, setPaymentReady] = useState(false);
  const [paymentConfirmation, setPaymentConfirmation] = useState<
    "confirming" | "paid" | "card-saved" | null
  >(null);
  const [cancellationPolicyOpen, setCancellationPolicyOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [planVersion,acceptPlan]=useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [holidayPlanOpen, setHolidayPlanOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setPageLoading(true);
      setError(null);
      try {
        const query = new URLSearchParams();
        const returnParams = new URLSearchParams(window.location.search);
        if (vslRefresh > 0 || isEstimateCheckoutReturn(returnParams)) {
          query.set("continueAfterVsl", "1");
        }
        if (previewToken) query.set("previewToken", previewToken);
        const suffix = query.size > 0 ? `?${query.toString()}` : "";
        const estRes = await fetch(`/api/portal/estimates/${token}${suffix}`, {
          cache: "no-store",
        });
        const estData = await estRes.json().catch(() => ({}));
        if (!estRes.ok) {
          if (!cancelled) {
            setError(estData.error ?? "This estimate link is invalid or no longer available.");
            setEstimate(null);
            setVslGate(null);
            setCompany(null);
          }
          return;
        }
        if (cancelled) return;
        if (estData.vslGate) {
          setVslGate(estData.vslGate as VslGate);
          setEstimate(null);
          setCompany(estData.company ?? null);
          setAuthenticated(Boolean(estData.authenticated));
          setStaffPreview(false);
          return;
        }
        if (!estData.estimate) {
          setError("This estimate link is invalid or no longer available.");
          setEstimate(null);
          setVslGate(null);
          setCompany(null);
          return;
        }
        setVslGate(null);
        setEstimate((current) =>
          current?.status === "APPROVED" && estData.estimate.status === "SENT"
            ? current
            : estData.estimate
        );
        setPaymentReady((current) =>
          current || Boolean(estData.estimate.needsScheduling || estData.estimate.depositPaidAt)
        );
        setCompany(estData.company ?? null);
        setAuthenticated(Boolean(estData.authenticated));
        setStaffPreview(preview && Boolean(estData.staffPreview));
        const defaultId = defaultPresentOptionId(estData.estimate.options ?? []);
        setSelectedOptionId(estData.estimate.selectedOptionId ?? defaultId);
        setLeaseCommitmentYears(
          Object.fromEntries(
            (estData.estimate.options ?? [])
              .filter((option: Estimate["options"][number]) => option.pricingMode === "lease")
              .map((option: Estimate["options"][number]) => [
                option.id,
                parseHolidayLeaseCommitmentYears(option.leaseContractYears),
              ])
          )
        );

        if (estData.estimate?.hasDesign) {
          const designQuery = previewToken
            ? `?previewToken=${encodeURIComponent(previewToken)}`
            : "";
          const designRes = await fetch(`/api/portal/estimates/${token}/design${designQuery}`);
          if (designRes.ok) {
            const designData = await designRes.json();
            if (!cancelled) {
              setDesignSnapshot(designData.design?.snapshot ?? null);
            }
          }
        }
      } catch {
        if (!cancelled) {
          setError("Could not load this estimate. Please try again.");
        }
      } finally {
        if (!cancelled) setPageLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [preview, previewToken, token, vslRefresh]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const payment = params.get("payment");
    const sessionId = params.get("session_id");
    const deposit = params.get("deposit");
    if (deposit === "success") {
      setPaymentConfirmation("confirming");
      if (!sessionId) {
        toast.message("Your payment is still being confirmed. Refresh in a moment.");
        return;
      }
      setLoading(true);
      fetch(`/api/portal/estimates/${token}/deposit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      })
        .then(async (res) => {
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ready) {
            throw new Error(data.error ?? "Payment could not be verified");
          }
          setEstimate((current) => current
            ? {
                ...current,
                status: "APPROVED",
                needsScheduling: Boolean(data.needsScheduling),
                depositPaidAt: data.depositPaidAt ?? current.depositPaidAt,
              }
            : current);
          setPaymentReady(true);
          setPaymentConfirmation("paid");
          toast.success("Payment submitted. Your estimate is approved.");
          window.history.replaceState({}, "", window.location.pathname);
        })
        .catch((error) => {
          setPaymentConfirmation(null);
          toast.error(error instanceof Error ? error.message : "Payment could not be verified");
        })
        .finally(() => setLoading(false));
      return;
    }
    if (deposit === "cancelled") {
      toast.message("Payment was cancelled. Choose an option to continue.");
      window.history.replaceState({}, "", window.location.pathname);
      return;
    }
    if (payment === "card-cancelled") {
      toast.message("Card setup was cancelled.");
      window.history.replaceState({}, "", window.location.pathname);
      return;
    }
    if (payment !== "card-saved" || !sessionId) return;

    setPaymentConfirmation("confirming");
    setPayLaterLoading(true);
    fetch(`/api/portal/estimates/${token}/pay-later`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ?? "Card setup could not be verified");
        setEstimate((current) =>
          current ? { ...current, status: "APPROVED", needsScheduling: true } : current
        );
        setPaymentReady(true);
        setPaymentConfirmation("card-saved");
        toast.success("Card saved on file for future payments. Your estimate is approved.");
        window.history.replaceState({}, "", window.location.pathname);
      })
      .catch((error) => {
        setPaymentConfirmation(null);
        toast.error(error instanceof Error ? error.message : "Card setup could not be verified");
      })
      .finally(() => setPayLaterLoading(false));
  }, [token]);

  const displayOptions = useMemo(() => {
    if (!estimate) return [];
    return estimate.options.map((option) => {
      if (option.pricingMode !== "lease") return option;
      const years =
        leaseCommitmentYears[option.id] ??
        parseHolidayLeaseCommitmentYears(option.leaseContractYears);
      const applicableDiscounts = (estimate.discounts ?? []).filter(
        (discount) => !discount.optionId || discount.optionId === option.id
      );
      const pricing = calculateHolidayLeaseCommitmentPricing({
        subtotal: option.subtotal,
        years,
        discounts: applicableDiscounts,
      });
      return {
        ...option,
        leaseContractYears: years,
        description: withHolidayLeaseCommitmentDescription(option.description, years),
        discountTotal: pricing.discountTotal,
        total: pricing.total,
      };
    });
  }, [estimate, leaseCommitmentYears]);

  const displayDiscounts = useMemo(() => {
    if (!estimate) return [];
    const discounts = (estimate.discounts ?? []).filter(
      (discount) => !isHolidayLeaseCommitmentDiscount(discount)
    );
    for (const option of displayOptions) {
      if (option.pricingMode !== "lease") continue;
      const commitment = holidayLeaseCommitmentDiscount(
        option.id,
        option.leaseContractYears ?? 1
      );
      if (commitment) discounts.push(commitment);
    }
    return discounts;
  }, [displayOptions, estimate]);

  const activeOption = useMemo(() => {
    if (!displayOptions.length) return null;
    return displayOptions.find((o) => o.id === selectedOptionId) ?? displayOptions[0] ?? null;
  }, [displayOptions, selectedOptionId]);
  const activeSubscriptionAgreement = activeOption?.subscriptionAgreement
    ? {
        ...activeOption.subscriptionAgreement,
        annualSubscriptionFee: activeOption.total,
        bookingDeposit: Math.round(activeOption.total * 50) / 100,
        installationPayment: Math.round(activeOption.total * 50) / 100,
      }
    : null;

  function displayTotal() {
    if (!estimate) return 0;
    if (activeOption) return activeOption.total;
    if (selectedTier === "PREMIUM" && estimate.premiumOptionTotal != null) {
      return estimate.premiumOptionTotal;
    }
    return estimate.total;
  }

  function getPoint(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ("touches" in e) {
      const touch = e.touches[0];
      return {
        x: (touch.clientX - rect.left) * scaleX,
        y: (touch.clientY - rect.top) * scaleY,
      };
    }
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function startDraw(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    setDrawing(true);
    const point = getPoint(e);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
  }

  function draw(e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) {
    if (!drawing) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const point = getPoint(e);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    hasInk.current = true;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasInk.current = false;
  }

  function openApproval() {
    hasInk.current = false;
    setTermsAccepted(false);
    setApprovalOpen(true);
  }

  function closeApproval() {
    if (loading) return;
    hasInk.current = false;
    setTermsAccepted(false);
    setApprovalOpen(false);
  }

  async function sign() {
    if (staffPreview) return;
    const canvas = canvasRef.current;
    if (!canvas || !estimate) return;
    if(estimate.planOffer && planVersion!==estimate.planOffer.version)return toast.error("Read and accept the plan agreement first.");
    if (!termsAccepted) {
      toast.error("Please accept the Terms and Conditions before signing");
      return;
    }
    if (!hasInk.current) {
      toast.error("Please sign before approving");
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/portal/estimates/${token}/signature`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signature: canvas.toDataURL("image/png"),
          selectedQuoteTier: selectedTier,
          selectedOptionId,
          acceptedTerms: true,planVersion,
          leaseContractYears:
            activeOption?.pricingMode === "lease"
              ? activeOption.leaseContractYears ?? 1
              : undefined,
        }),
      });
      const data = await res.json();
      if(!res.ok && data.setupUrl){window.location.assign(data.setupUrl);return}
      if (!res.ok) throw new Error(data.error ?? "Failed to sign");
      setEstimate(data.estimate);
      setApprovalOpen(false);
      setTermsAccepted(false);
      hasInk.current = false;
      toast.success(
        estimate.holidayRecurringService
          ? "Signature saved. Save a card on file for future payments to complete your approval."
          : "Signature saved. Choose how you would like to handle payment."
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sign");
    } finally {
      setLoading(false);
    }
  }

  async function payDeposit() {
    if (staffPreview) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/portal/estimates/${token}/deposit`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Deposit failed");
      if (data.url) window.location.href = data.url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Deposit failed");
    } finally {
      setLoading(false);
    }
  }

  async function payLater() {
    if (staffPreview) return;
    setPayLaterLoading(true);
    try {
      const res = await fetch(`/api/portal/estimates/${token}/pay-later`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Could not start card setup");
      if (data.setupUrl) {
        window.location.href = data.setupUrl;
        return;
      }
      setEstimate((current) =>
        current ? { ...current, status: "APPROVED", needsScheduling: true } : current
      );
      setPaymentReady(true);
      setPaymentConfirmation("card-saved");
      toast.success("Your card is already on file. The office can invoice you when payment is due.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start card setup");
    } finally {
      setPayLaterLoading(false);
    }
  }

  if (pageLoading) {
    return (
      <main className="mx-auto max-w-lg p-8">
        <p className="text-sm text-muted-foreground">Loading your estimate…</p>
      </main>
    );
  }

  if (vslGate && company) {
    return (
      <EstimateVslGate
        slug={slug}
        token={token}
        gate={vslGate}
        company={company}
        authenticated={authenticated}
        onContinue={() => setVslRefresh((current) => current + 1)}
      />
    );
  }

  if (error || !estimate || !company) {
    return (
      <main className="mx-auto max-w-lg space-y-3 p-8">
        <h1 className="text-xl font-semibold text-storm-navy">Estimate unavailable</h1>
        <p className="text-sm text-muted-foreground">
          {error ?? "This estimate link is invalid or no longer available."}
        </p>
      </main>
    );
  }

  const canSign = !staffPreview && estimate.status === "SENT" && !estimate.signedAt;
  const requiresDeposit =
    estimate.depositRequired && displayTotal() > estimate.depositThreshold;
  const needsPaymentChoice =
    !staffPreview &&
    Boolean(estimate.signedAt) &&
    (estimate.status === "SENT" || estimate.status === "APPROVED") &&
    !estimate.depositPaidAt &&
    !estimate.needsScheduling &&
    !paymentReady;
  const depositDue = requiresDeposit
    ? estimate.depositType === "FIXED"
      ? Number(estimate.depositAmount ?? 0)
      : Math.round(displayTotal() * (Number(estimate.depositAmount ?? 50) / 100) * 100) / 100
    : 0;
  const paymentDue = depositDue > 0 ? depositDue : displayTotal();
  const cancellationFee = Math.max(0, Number(activeOption?.cancellationFee ?? 0));
  const requiresHolidayCard = Boolean(
    activeOption?.recurringYearlyService ?? estimate.holidayRecurringService
  );
  const warrantyText =
    activeOption?.pricingMode === "lease"
      ? null
      : estimate.warrantyText ?? company.estimateWarrantyText ?? null;
  const tech = estimate.visit?.technician ?? null;
  const photoSrc = techPhotoSrc(tech?.photoUrl);
  const showPermanentFinancing = Boolean(
    company.financingUrl &&
      activeOption &&
      hasPermanentLightingOption({
        options: [activeOption],
        lineItems: estimate.lineItems.filter(
          (item) => !item.optionId || item.optionId === activeOption.id
        ),
      })
  );
  const plan=estimate.planOffer;
  const planDetails=plan&&<section className="rounded-lg border bg-sky-50 p-4 text-sm">
    <strong>{plan.name} · {plan.zones} zones · ${Number(plan.amount).toFixed(2)} {plan.frequency.toLowerCase().replaceAll("_"," ")}</strong>
    <p>Billed separately to your saved card. {plan.years?plan.years+" year term":"Until cancelled"}. {plan.autoRenew?"Renews automatically.":"No automatic renewal."}</p>
    <p className="my-3 whitespace-pre-wrap">{plan.terms}</p>
  </section>;
  const approvalControls = (
    <div className="space-y-4">
      {planDetails}
      {plan&&<label className="flex gap-2"><input type="checkbox" checked={planVersion===plan.version} onChange={e=>acceptPlan(e.target.checked?plan.version:"")}/>I have read and agree to this plan and authorize the displayed payments. My estimate signature also signs this agreement.</label>}
      <div className="flex items-start gap-3 rounded-lg border border-slate-300 bg-white p-4">
        <Checkbox
          id="estimate-legal-acceptance"
          aria-labelledby="estimate-legal-acceptance-copy"
          checked={termsAccepted}
          onCheckedChange={(checked) => {
            const accepted = checked === true;
            setTermsAccepted(accepted);
            if (!accepted) hasInk.current = false;
          }}
          disabled={loading}
          className="mt-0.5 h-9 w-9 rounded-md [&_svg]:h-5 [&_svg]:w-5"
        />
        <p id="estimate-legal-acceptance-copy" className="text-sm leading-6 text-slate-700">
          I have read and accept the{" "}
          <a
            href="#estimate-terms-contract"
            className="font-medium text-[#4C9BC8] underline underline-offset-2"
          >
            Terms and Conditions
          </a>
          , <LegalDocLink href={company.termsOfServiceUrl}>Terms of Service</LegalDocLink>, and{" "}
          <LegalDocLink href={company.privacyPolicyUrl}>Privacy Policy</LegalDocLink>, and I
          understand the scope of work quoted includes only that shown in the{" "}
          {activeOption?.holidayPlan ? (
            <button
              type="button"
              className="font-medium text-[#4C9BC8] underline underline-offset-2"
              onClick={() => setHolidayPlanOpen(true)}
            >
              project plans
            </button>
          ) : (
            <span className="font-medium">project plans</span>
          )}
          .
        </p>
      </div>

      {termsAccepted ? (
        <div className="space-y-3">
          <div>
            <p className="text-sm font-medium text-slate-900">Signature</p>
            <p className="text-xs text-slate-600">Sign with your finger or mouse in the box.</p>
          </div>
          <canvas
            ref={canvasRef}
            width={700}
            height={240}
            className="h-36 w-full touch-none rounded border border-slate-300 bg-white sm:h-40"
            onMouseDown={startDraw}
            onMouseMove={draw}
            onMouseUp={() => setDrawing(false)}
            onMouseLeave={() => setDrawing(false)}
            onTouchStart={startDraw}
            onTouchMove={draw}
            onTouchEnd={() => setDrawing(false)}
          />
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={clearSignature} disabled={loading}>
              Clear
            </Button>
            <Button type="button" onClick={() => void sign()} disabled={loading}>
              {loading ? "Submitting..." : "Sign and continue"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          Check the acceptance box to continue to the signature.
        </p>
      )}
    </div>
  );

  return (
    <PortalShell
      slug={slug}
      companyName={company.name}
      emailLogoUrl={company.emailLogoUrl}
      features={company.features as never}
      guest={!authenticated}
    >
      <div className="space-y-6">
        {staffPreview ? (
          <div className="rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
            Customer-facing preview — signing, payments, and customer actions are disabled.
          </div>
        ) : null}
        {authenticated ? (
          <Link href={`/portal/${slug}`} className="text-sm text-primary hover:underline">
            ← Back to portal
          </Link>
        ) : null}

        {paymentConfirmation ? (
          <div
            className={
              paymentConfirmation === "confirming"
                ? "rounded-lg border border-amber-200 bg-amber-50 p-4 text-amber-950"
                : "flex items-start gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-emerald-950"
            }
            role="status"
          >
            {paymentConfirmation !== "confirming" ? (
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" />
            ) : null}
            <div>
              <p className="font-semibold">
                {paymentConfirmation === "confirming"
                  ? "Confirming your payment…"
                  : paymentConfirmation === "paid"
                    ? "Payment confirmed — thank you!"
                    : "Card saved and estimate approved"}
              </p>
              {paymentConfirmation !== "confirming" ? (
                <p className="mt-1 text-sm">
                  Your approval is complete. The office will contact you about scheduling.
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div>
          <h1 className="text-2xl font-semibold">Proposal from {company.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            {company.supportEmail ? <a className="inline-flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-primary transition-colors hover:bg-muted" href={`mailto:${company.supportEmail}`}><Mail className="h-4 w-4" aria-hidden="true" /><span><span className="font-medium">Email</span> {company.supportEmail}</span></a> : null}
            {company.phone ? <>
              <a className="inline-flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-primary transition-colors hover:bg-muted" href={`tel:${company.phone.replace(/[^+\d]/g, "")}`}><Phone className="h-4 w-4" aria-hidden="true" /><span><span className="font-medium">Call</span> {formatPhoneDisplay(company.phone)}</span></a>
              <a className="inline-flex items-center gap-2 rounded-md border bg-white px-3 py-2 text-primary transition-colors hover:bg-muted" href={`sms:${company.phone.replace(/[^+\d]/g, "")}`}><MessageSquare className="h-4 w-4" aria-hidden="true" /><span><span className="font-medium">Text</span> {formatPhoneDisplay(company.phone)}</span></a>
            </> : null}
          </div>
          {estimate.status !== "SENT" || estimate.signedAt ? (
            <p className="text-sm text-muted-foreground capitalize">
              {estimate.status === "SENT"
                ? "Pending payment arrangement"
                : estimate.status.toLowerCase()}
            </p>
          ) : null}
          {estimate.expiresAt ? (
            <p className="text-sm">Expires {format(new Date(estimate.expiresAt), "MMM d, yyyy")}</p>
          ) : null}
          {showPermanentFinancing && company.financingUrl ? (
            <Button className="mt-3" variant="outline" asChild>
              <a href={company.financingUrl} target="_blank" rel="noopener noreferrer">
                Pay as low as $99/mo when you qualify
              </a>
            </Button>
          ) : null}
        </div>

        {estimate.holidayPreviewImageUrl ? (
          <section className="space-y-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={
                absolutePublicBlobUrl(estimate.holidayPreviewImageUrl) ??
                estimate.holidayPreviewImageUrl
              }
              alt="Lighting preview"
              className="w-full rounded-lg border border-border object-cover"
            />
            <p className="text-xs text-muted-foreground">
              {estimate.holidayPreviewDisclaimer ??
                "This preview is AI generated and is not a guarantee of exact light placement."}
            </p>
          </section>
        ) : null}

        {(tech || estimate.visit?.startAt) && (
          <section className="rounded-lg border bg-white p-4">
            <div className="flex items-start gap-3">
              {tech ? (
                photoSrc ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photoSrc}
                    alt=""
                    className="h-12 w-12 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-sm font-semibold">
                    {tech.name.charAt(0)}
                  </div>
                )
              ) : null}
              <div className="min-w-0 flex-1">
                {tech ? (
                  <>
                    <p className="font-medium">{tech.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {tech.title?.trim() || "Your technician"}
                    </p>
                  </>
                ) : null}
                {estimate.visit?.startAt ? (
                  <p className="mt-1 text-sm">
                    Appointment{" "}
                    {format(new Date(estimate.visit.startAt), "EEE, MMM d · h:mm a")}
                    {estimate.visit.endAt
                      ? ` – ${format(new Date(estimate.visit.endAt), "h:mm a")}`
                      : ""}
                  </p>
                ) : null}
              </div>
            </div>
          </section>
        )}

        {estimate.hasDesign && designSnapshot ? (
          <section className="space-y-2">
            <h2 className="text-sm font-medium">System layout</h2>
            <p className="text-xs text-muted-foreground">
              Click each zone to see sprinkler head locations.
            </p>
            <DesignZoneViewer snapshot={designSnapshot as never} />
          </section>
        ) : null}

        {estimate.lineItems.some(i=>i.sku==="INST-SYSTEM") && <section className="space-y-3">
          <h2 className="text-lg font-semibold">Installation documents</h2>
          {displayOptions.filter(o=>estimate.lineItems.some(i=>i.sku==="INST-SYSTEM"&&i.optionId===o.id)).map((o,index)=>
            <div key={o.id} className="flex flex-wrap gap-3">
              {(index===0?["plan","coi","guide"]:["plan"]).map(key=>{
                const query=new URLSearchParams({installationDocument:key,installationOption:o.id,continueAfterVsl:"1"});
                if(previewToken) query.set("previewToken",previewToken);
                return <a key={key} className="rounded-md border px-4 py-2 text-sm font-medium" rel="noreferrer"
                  href={"/api/portal/estimates/"+encodeURIComponent(token)+"?"+query}>
                  {key==="plan"?"Irrigation design · "+o.label:key==="coi"?"Certificate of insurance":"15 questions to ask an irrigation contractor"} ↓
                </a>;
              })}
            </div>)}
        </section>}
        {planDetails}
        {(estimate.options?.length ?? 0) > 0 ? (
          <section className="space-y-3">
            <EstimateOptionPresentCards
              options={displayOptions.map((o) => ({
                ...o,
                description: o.description ?? null,
                photoUrl: o.photoUrl ?? null,
              }))}
              lineItems={estimate.lineItems}
              plan={plan}
              discounts={displayDiscounts}
              selectedId={selectedOptionId}
              onSelect={setSelectedOptionId}
              onCancellationPolicy={(optionId) => {
                setSelectedOptionId(optionId);
                setCancellationPolicyOpen(true);
              }}
              approvedId={estimate.signedAt ? estimate.selectedOptionId : null}
              approvedLabel={estimate.status === "APPROVED" ? "Approved option" : "Customer selected"}
              onLeaseCommitmentChange={(optionId, years) =>
                setLeaseCommitmentYears((current) => ({ ...current, [optionId]: years }))
              }
            />
          </section>
        ) : canSign && estimate.premiumOptionTotal != null ? (
          <section className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              className={`rounded-lg border p-4 text-left ${selectedTier === "STANDARD" ? "border-primary ring-2 ring-primary/30" : ""}`}
              onClick={() => setSelectedTier("STANDARD")}
            >
              <p className="font-medium">Standard</p>
              <p className="text-sm text-muted-foreground">Quality irrigation system installation</p>
            </button>
            <button
              type="button"
              className={`rounded-lg border p-4 text-left ${selectedTier === "PREMIUM" ? "border-primary ring-2 ring-primary/30" : ""}`}
              onClick={() => setSelectedTier("PREMIUM")}
            >
              <p className="font-medium">Premium</p>
              <p className="text-sm text-muted-foreground">
                PRS heads, flow & weather sensors, 1-year maintenance
              </p>
              <p className="mt-2 font-semibold">
                {formatCurrency(estimate.premiumOptionTotal)}
              </p>
            </button>
          </section>
        ) : null}

        {activeOption?.holidayPlan ? (
          <section className="flex flex-col gap-3 rounded-lg border bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-medium">Project plans</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Review the satellite measurements and proposed lighting markings.
              </p>
            </div>
            <Button type="button" variant="outline" onClick={() => setHolidayPlanOpen(true)}>
              <Map className="h-4 w-4" />
              View Plans
            </Button>
          </section>
        ) : null}

        {warrantyText ? (
          <section className="rounded-lg border bg-white p-4">
            <h2 className="mb-2 text-sm font-medium">Warranty</h2>
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{warrantyText}</p>
          </section>
        ) : null}

        {canSign ? (
          <div id="portal-estimate-sign" className="space-y-3 rounded-lg border bg-white p-4">
            <Button
              type="button"
              className="h-20 w-full text-xl font-semibold"
              onClick={openApproval}
              disabled={loading}
            >
              Approve {formatCurrency(displayTotal())}
            </Button>
            {requiresHolidayCard ? (
              <button
                type="button"
                className="w-full text-center text-sm font-medium text-[#4C9BC8] underline underline-offset-2"
                onClick={() => setCancellationPolicyOpen(true)}
              >
                Cancellation Fee: {formatCurrency(cancellationFee)}
              </button>
            ) : null}
          </div>
        ) : needsPaymentChoice ? (
          <section className="space-y-4 rounded-lg border border-primary/30 bg-primary/5 p-4">
            <div>
              <h2 className="font-semibold">
                {requiresHolidayCard ? "Save a card on file" : "Complete your approval"}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {requiresHolidayCard
                  ? "Your estimate requires a card on file for future yearly billing."
                  : `${depositDue > 0 ? "Pay the required deposit" : "Pay the estimate"} now, or save a card on file so the office can invoice you when payment is due. Your estimate is approved after you complete either option.`}
              </p>
            </div>
            <div className="rounded-md border-2 border-sky-300 bg-sky-50 px-4 py-3 text-sm text-sky-950">
              <p className="font-semibold">Save card on file</p>
              <p className="mt-1">
                This securely stores your card for future authorized payments. Saving a card does not process a payment.
              </p>
            </div>
            <div className={requiresHolidayCard ? "grid gap-2" : "grid gap-2 sm:grid-cols-2"}>
              {!requiresHolidayCard && paymentDue > 0 ? (
                <Button onClick={() => void payDeposit()} disabled={loading || payLaterLoading}>
                  {loading ? "Loading..." : `Pay ${formatCurrency(paymentDue)} now`}
                </Button>
              ) : null}
              <Button
                variant="outline"
                onClick={() => void payLater()}
                disabled={loading || payLaterLoading}
              >
                {payLaterLoading
                  ? "Opening secure card form..."
                  : "Save card on file"}
              </Button>
            </div>
          </section>
        ) : estimate.status === "APPROVED" &&
          (estimate.needsScheduling || paymentReady) &&
          Boolean(estimate.signedAt) ? (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
            Your estimate is approved. The office will contact you to schedule the work.
          </div>
        ) : estimate.signedAt ? (
          <p className="text-sm text-muted-foreground">
            Signed on {format(new Date(estimate.signedAt), "MMM d, yyyy")}
          </p>
        ) : null}
      </div>
      {activeSubscriptionAgreement ? (
        <HolidaySubscriptionAgreementDialog
          open={approvalOpen}
          onClose={closeApproval}
          agreement={activeSubscriptionAgreement}
          companyName={company.name}
          title="Terms and Conditions"
          footerContent={approvalControls}
        />
      ) : null}
      {approvalOpen && !activeSubscriptionAgreement ? (
        <div
          className="fixed inset-0 z-[350] flex items-center justify-center bg-black/55 p-3 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="estimate-approval-title"
        >
          <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
            <header className="flex items-start justify-between gap-4 border-b px-5 py-4 sm:px-7">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-700">
                  {company.name}
                </p>
                <h2 id="estimate-approval-title" className="mt-1 text-xl font-bold text-slate-950">
                  Terms and Conditions
                </h2>
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label="Close approval"
                onClick={closeApproval}
                disabled={loading}
              >
                <X className="h-5 w-5" />
              </Button>
            </header>
            <div className="overflow-y-auto px-5 py-6 sm:px-7">
              <section id="estimate-terms-contract" className="space-y-3 text-sm leading-6 text-slate-700">
                <h3 className="font-semibold text-slate-950">Estimate approval agreement</h3>
                <p>
                  By approving this estimate, you accept the selected option and the quoted scope
                  of work for {formatCurrency(displayTotal())}. Work outside the quoted scope
                  requires a separately approved change.
                </p>
                <p>
                  Your electronic signature records your approval of this estimate and the legal
                  documents acknowledged below.
                </p>
              </section>
            </div>
            <footer className="border-t bg-slate-50 px-5 py-4 sm:px-7">
              {approvalControls}
            </footer>
          </div>
        </div>
      ) : null}
      {activeOption?.holidayPlan ? (
        <HolidayCustomerPlanDialog
          open={holidayPlanOpen}
          onClose={() => setHolidayPlanOpen(false)}
          plan={activeOption.holidayPlan}
          estimateToken={token}
          previewToken={previewToken}
        />
      ) : null}
      {requiresHolidayCard && cancellationPolicyOpen ? (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="holiday-cancellation-title">
          <button
            type="button"
            className="absolute inset-0 bg-black/50"
            aria-label="Close cancellation policy"
            onClick={() => setCancellationPolicyOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border border-border bg-white p-5 shadow-xl">
            <h2 id="holiday-cancellation-title" className="text-lg font-semibold">Holiday lighting cancellation policy</h2>
            <div className="mt-3 space-y-3 text-sm text-muted-foreground">
              <p>
                By approving this estimate, you understand that the materials being installed have
                a cost that {company.name} bears as a business. In exchange, we assume you will
                return as a customer each year.
              </p>
              <p>
                If you cancel this yearly service within 5 years, you will be expected to pay the
                listed MSRP cost of the installed materials. The cancellation fee for this design
                is <strong className="text-foreground">{formatCurrency(cancellationFee)}</strong>.
              </p>
              <p>You may transfer the service to another property with no cancellation fee.</p>
              <p>You may also apply the cancellation fee as a credit toward permanent lighting.</p>
            </div>
            <Button type="button" className="mt-5 w-full" onClick={() => setCancellationPolicyOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      ) : null}
    </PortalShell>
  );
}
