"use client";
import { PlanRow, PlanTotal, usePlanLine } from "./PlanLine";
import { FullInstallation } from "./FullInstallation";

import { approvalLocked, approvedOption } from "@/lib/estimates/approval-option";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { format } from "date-fns";
import {
  ArrowLeft,
  Banknote,
  Ban,
  CheckCircle2,
  Copy,
  FileText,
  Eye,
  Loader2,
  Pencil,
  Plus,
  Presentation,
  Send,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { isFieldRole } from "@/lib/employees";
import { EstimateDesignSection } from "@/components/estimates/EstimateDesignSection";
import { EstimateInvoiceDialog } from "@/components/estimates/EstimateInvoiceDialog";
import { EstimatePostApprovalDialog } from "@/components/estimates/EstimatePostApprovalDialog";
import { EstimatePresentMode } from "@/components/estimates/EstimatePresentMode";
import { EstimateSendDialog } from "@/components/estimates/EstimateSendDialog";
import { HolidayLightingPlanSection } from "@/components/holiday-lighting/HolidayLightingPlanSection";
import { PlanPicker } from "./PlanPicker";
import { ItemPicker } from "@/components/price-book/ItemPicker";
import { CustomerNameWithBadge } from "@/components/customers/CustomerNameWithBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatEstimateLineQtyPrice } from "@/lib/estimates/format-line";
import { MAX_ESTIMATE_OPTIONS } from "@/lib/estimates/limits";
import { hasPermanentLightingOption } from "@/lib/estimates/permanent-lighting";
import { canEditEstimateHolidayLightingSpecs } from "@/lib/holiday-lighting/spec-permissions";
import { formatPhoneDisplay } from "@/lib/inbox/phone";
import { blobProxyUrl } from "@/lib/blob/urls";
import type { PriceBookItemDTO } from "@/lib/price-book/types";

type EstimateOptionData = {
  id: string;
  letter: string | null;
  label: string;
  description?: string | null;
  internalNotes?: string | null;
  photoUrl?: string | null;
  declinedAt?: string | null;
  sortOrder: number;
  subtotal: number;
  discountTotal: number;
  total: number;
  displayNumber: string;
};

type EstimateData = {
  employeeApproval?: { employeeId: string; employeeName: string; approvedAt: string } | null;
  id: string;
  estimateNumber: string | null;
  portalPath: string | null;
  staffPreviewPath: string | null;
  status: string;
  expiresAt: string | null;
  depositRequired: boolean;
  selectedOptionId: string | null;
  subtotal: number;
  discountTotal: number;
  total: number;
  signatureBlobUrl: string | null;
  signedAt: string | null;
  sentAt: string | null;
  sentBy: { id: string; name: string; firstName: string; lastName: string } | null;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    doNotService: boolean;
  };
  property: { id: string; name: string; address: string | null } | null;
  visit: { id: string; title: string; startAt: string } | null;
  options: EstimateOptionData[];
  lineItems: Array<{
    sku?:string; imageUrl?:string;
    id: string;
    optionId: string | null;
    name: string;
    description: string | null;
    quantity: number;
    unitPrice: number;
    unit?: string;
    total: number;
  }>;
  discounts: Array<{
    id: string;
    optionId: string | null;
    label: string | null;
    type: "PERCENT" | "FIXED";
    amount: number;
  }>;
  notes: Array<{
    id: string;
    body: string;
    createdAt: string;
    author: { id: string; name: string } | null;
  }>;
  attachments: Array<{
    id: string;
    blobUrl: string;
    fileName: string;
    mimeType: string;
    createdAt: string;
  }>;
  designProjectId?: string | null;
  designVersionId?: string | null;
  designExportMetadata?: Record<string, unknown> | null;
  designInternalBom?: Array<Record<string, unknown>> | null;
  estimatedManHours?: number | null;
  installDurationDays?: number | null;
  needsScheduling?: boolean;
  premiumOptionTotal?: number | null;
  financingUrl?: string | null;
};

type Props = { estimateId: string };

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
}

function SignaturePad({ onSave, saving }: { onSave: (dataUrl: string) => Promise<void>; saving: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const hasInk = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.strokeStyle = "#111";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  function getPoint(e: React.MouseEvent | React.TouchEvent) {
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

  function startDraw(e: React.MouseEvent | React.TouchEvent) {
    e.preventDefault();
    drawing.current = true;
    const ctx = canvasRef.current?.getContext("2d");
    const point = getPoint(e);
    ctx?.beginPath();
    ctx?.moveTo(point.x, point.y);
  }

  function draw(e: React.MouseEvent | React.TouchEvent) {
    if (!drawing.current) return;
    e.preventDefault();
    const ctx = canvasRef.current?.getContext("2d");
    const point = getPoint(e);
    ctx?.lineTo(point.x, point.y);
    ctx?.stroke();
    hasInk.current = true;
  }

  function stopDraw() {
    drawing.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasInk.current = false;
  }

  async function save() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!hasInk.current) {
      toast.error("Customer signature is required");
      return;
    }
    await onSave(canvas.toDataURL("image/png"));
  }

  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Have the customer sign with their finger or stylus, then save to approve.
      </p>
      <canvas
        ref={canvasRef}
        width={700}
        height={240}
        className="h-48 w-full touch-none rounded-md border border-border bg-white sm:h-56"
        onMouseDown={startDraw}
        onMouseMove={draw}
        onMouseUp={stopDraw}
        onMouseLeave={stopDraw}
        onTouchStart={startDraw}
        onTouchMove={draw}
        onTouchEnd={stopDraw}
      />
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={clear}>
          Clear
        </Button>
        <Button type="button" size="sm" onClick={save} disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Approve with signature"}
        </Button>
      </div>
    </div>
  );
}

export function EstimateDetail({ estimateId }: Props) {
  const router = useRouter();
  const { data: session } = useSession();
  const canDelete = !isFieldRole(session?.user?.role ?? "");
  const [estimate, setEstimate] = useState<EstimateData | null>(null);
  const [loading, setLoading] = useState(true);
  const [pickerOpen, setPickerOpen] = useState(false);
  const planLine = usePlanLine(estimateId, !pickerOpen && !!session?.user && session.user.role !== "INSTALLER");
  const [noteBody, setNoteBody] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteBody, setEditNoteBody] = useState("");
  const [noteActionId, setNoteActionId] = useState<string | null>(null);
  const [discountLabel, setDiscountLabel] = useState("");
  const [discountAmount, setDiscountAmount] = useState("");
  const [discountType, setDiscountType] = useState<"PERCENT" | "FIXED">("FIXED");
  const [saving, setSaving] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [postApprovalOpen, setPostApprovalOpen] = useState(false);
  const [sendDialogOpen, setSendDialogOpen] = useState(false);
  const [invoiceDialogOpen, setInvoiceDialogOpen] = useState(false);
  const [presentOpen, setPresentOpen] = useState(false);
  const [financingSending, setFinancingSending] = useState(false);
  const [postApprovalMode, setPostApprovalMode] = useState<"choose" | "today" | "schedule">(
    "choose"
  );
  const [activeOptionId, setActiveOptionId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/estimates/${estimateId}`);
    if (res.ok) {
      const data = (await res.json()) as EstimateData;
      setEstimate(data);
      setActiveOptionId((current) => {
        if (current && data.options.some((o) => o.id === current)) return current;
        return data.selectedOptionId ?? data.options[0]?.id ?? null;
      });
    }
  }, [estimateId]);

  useEffect(() => {
    load()
      .catch(() => toast.error("Failed to load estimate"))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const paymentResult = url.searchParams.get("payment");
    if (!paymentResult) return;

    if (paymentResult === "success") {
      toast.success("Payment submitted", {
        description: "The estimate will update as soon as Stripe confirms the payment.",
      });
      void load();
    } else if (paymentResult === "cancelled") {
      toast.message("Payment was cancelled. No charge was made.");
    }

    url.searchParams.delete("payment");
    window.history.replaceState({}, "", `${url.pathname}${url.search}${url.hash}`);
  }, [load]);

  // Poll while waiting for the customer to approve on the portal link.
  useEffect(() => {
    if (estimate?.status !== "SENT") return;
    const id = window.setInterval(() => {
      void load();
    }, 4000);
    return () => window.clearInterval(id);
  }, [estimate?.status, load]);

  function openPostApproval(mode: "choose" | "today" | "schedule") {
    setPostApprovalMode(mode);
    setPostApprovalOpen(true);
  }

  async function addLineItem(item: PriceBookItemDTO) {
    setSaving(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/line-items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          priceBookItemId: item.id,
          name: item.name,
          description: item.description,
          unitPrice: Number(item.unitPrice),
          quantity: 1,
          optionId: activeOptionId,
        }),
      });
      if (!res.ok) {
        toast.error("Failed to add line item");
        return;
      }
      const data = (await res.json()) as EstimateData;
      setEstimate(data);
    } finally {
      setSaving(false);
    }
  }

  async function removeLineItem(lineItemId: string) {
    const res = await fetch(
      `/api/estimates/${estimateId}/line-items?lineItemId=${encodeURIComponent(lineItemId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      toast.error("Failed to remove line item");
      return;
    }
    setEstimate(await res.json());
  }

  async function addDiscount(e: React.FormEvent) {
    e.preventDefault();
    if (!discountAmount) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/discounts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: discountLabel || null,
          type: discountType,
          amount: Number(discountAmount),
          optionId: activeOptionId,
        }),
      });
      if (!res.ok) {
        toast.error("Failed to add discount");
        return;
      }
      setDiscountLabel("");
      setDiscountAmount("");
      setEstimate(await res.json());
    } finally {
      setSaving(false);
    }
  }

  async function removeDiscount(discountId: string) {
    const res = await fetch(
      `/api/estimates/${estimateId}/discounts?discountId=${encodeURIComponent(discountId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      toast.error("Failed to remove discount");
      return;
    }
    setEstimate(await res.json());
  }

  async function addNote(e: React.FormEvent) {
    e.preventDefault();
    if (!noteBody.trim()) return;
    const res = await fetch(`/api/estimates/${estimateId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: noteBody }),
    });
    if (!res.ok) {
      toast.error("Failed to add note");
      return;
    }
    setNoteBody("");
    setEstimate(await res.json());
  }

  async function updateNote(noteId: string) {
    const trimmed = editNoteBody.trim();
    if (!trimmed) return;
    setNoteActionId(noteId);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/notes`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ noteId, body: trimmed }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Failed to update note");
      setEstimate(data as EstimateData);
      setEditingNoteId(null);
      setEditNoteBody("");
      toast.success("Note updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to update note");
    } finally {
      setNoteActionId(null);
    }
  }

  async function removeNote(noteId: string) {
    if (!window.confirm("Delete this note?")) return;
    setNoteActionId(noteId);
    try {
      const res = await fetch(
        `/api/estimates/${estimateId}/notes?noteId=${encodeURIComponent(noteId)}`,
        { method: "DELETE" }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Failed to delete note");
      setEstimate(data as EstimateData);
      if (editingNoteId === noteId) {
        setEditingNoteId(null);
        setEditNoteBody("");
      }
      toast.success("Note deleted");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete note");
    } finally {
      setNoteActionId(null);
    }
  }

  async function uploadAttachment(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    const res = await fetch(`/api/estimates/${estimateId}/attachments`, {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      toast.error("Failed to upload attachment");
      return;
    }
    await load();
  }

  async function sendFinancingText() {
    setFinancingSending(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/financing`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        toast.error(data.error ?? "Could not send financing text");
        return;
      }
      toast.success("Financing options texted to the customer");
    } finally {
      setFinancingSending(false);
    }
  }

  async function saveSignature(dataUrl: string) {
    setSaving(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/signature`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signature: dataUrl, selectedOptionId: activeOptionId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        toast.error(data.error ?? "Failed to save signature");
        return;
      }
      setEstimate(await res.json());
      toast.success("Estimate approved with signature");
      setPostApprovalMode("choose");
      setPostApprovalOpen(true);
    } finally {
      setSaving(false);
    }
  }

  async function deleteEstimate() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to delete estimate");
        return;
      }
      toast.success("Estimate deleted");
      router.push("/customers/estimates");
    } finally {
      setDeleting(false);
      setDeleteOpen(false);
    }
  }

  async function declineEstimate() {
    setDeclining(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "DECLINED" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error ?? "Failed to decline estimate");
        return;
      }
      setEstimate(data as EstimateData);
      toast.success("Estimate declined");
    } finally {
      setDeclining(false);
      setDeclineOpen(false);
    }
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading estimate...</p>;

  if (!estimate) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Estimate not found.</p>
        <Button variant="outline" asChild>
          <Link href="/customers/estimates">
            <ArrowLeft className="h-4 w-4" />
            Back to estimates
          </Link>
        </Button>
      </div>
    );
  }

  const activeOption =
    estimate.options.find((o) => o.id === activeOptionId) ?? estimate.options[0] ?? null;
  const optionLineItems = estimate.lineItems.filter(
    (item) => !activeOption || item.optionId === activeOption.id || !item.optionId
  );
  const optionDiscounts = estimate.discounts.filter(
    (d) => !activeOption || d.optionId === activeOption.id || !d.optionId
  );
  const locked = approvalLocked(estimate);
  const recordedId = approvedOption(estimate);
  const recordedOption = estimate.options.find(o => o.id === recordedId);
  const viewingOther = locked && recordedId !== (activeOption?.id ?? null);
  const scheduleAllowed = !viewingOther && (estimate.status === "APPROVED" ||
    (estimate.status === "SENT" && Boolean(estimate.signedAt)));
  const optionSubtotal = activeOption?.subtotal ?? estimate.subtotal;
  const optionDiscountTotal = activeOption?.discountTotal ?? estimate.discountTotal;
  const optionTotal = activeOption?.total ?? estimate.total;

  async function persistActiveOptionFields() {
    if (!activeOption) return;
    await fetch(`/api/estimates/${estimateId}/options`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        optionId: activeOption.id,
        label: activeOption.label,
        internalNotes: activeOption.internalNotes ?? "",
        description: activeOption.description ?? "",
      }),
    });
  }

  async function selectOption(optionId: string) {
    setActiveOptionId(optionId);
    if (locked) return;
    const res = await fetch(`/api/estimates/${estimateId}/options`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ optionId, select: true }),
    });
    if (res.ok) setEstimate(await res.json());
  }

  async function addOption(mode: "fresh" | "duplicate") {
    setSaving(true);
    try {
      const res = await fetch(`/api/estimates/${estimateId}/options`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          duplicateFromOptionId: mode === "duplicate" ? activeOptionId : undefined,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to add option");
        return;
      }
      const data = (await res.json()) as EstimateData;
      setEstimate(data);
      const newest = data.options[data.options.length - 1];
      if (newest) setActiveOptionId(newest.id);
      toast.success(mode === "duplicate" ? "Option duplicated" : "Blank option added");
    } finally {
      setSaving(false);
    }
  }

  async function removeOption(optionId: string) {
    if (!confirm("Delete this option and its line items?")) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/estimates/${estimateId}/options?optionId=${encodeURIComponent(optionId)}`,
        { method: "DELETE" }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error ?? "Failed to delete option");
        return;
      }
      const data = (await res.json()) as EstimateData;
      setEstimate(data);
      setActiveOptionId(data.selectedOptionId ?? data.options[0]?.id ?? null);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2 mb-2" asChild>
            <Link href="/customers/estimates">
              <ArrowLeft className="h-4 w-4" />
              Estimates
            </Link>
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">
              {activeOption?.displayNumber ?? estimate.estimateNumber ?? "Estimate"}
            </h1>
            <Badge variant="outline">
              {viewingOther ? "NOT APPROVED" : estimate.status === "SENT" && estimate.signedAt
                ? "AWAITING PAYMENT / CARD"
                : estimate.status}
            </Badge>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <CustomerNameWithBadge
              name={estimate.customer.name}
              doNotService={estimate.customer.doNotService}
              nameClassName="text-sm font-medium"
            />
          </div>
          {estimate.sentBy ? (
            <p className="text-sm text-muted-foreground">
              Sent by {estimate.sentBy.name}
              {estimate.sentAt
                ? ` · ${format(new Date(estimate.sentAt), "MMM d, yyyy h:mm a")}`
                : ""}
            </p>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {estimate.expiresAt
              ? `Expires ${format(new Date(estimate.expiresAt), "MMM d, yyyy")}`
              : "No expiry date"}
            {estimate.visit && (
              <>
                {" · "}
                <Link href={`/visits/${estimate.visit.id}`} className="text-primary hover:underline">
                  {estimate.visit.title}
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {estimate.staffPreviewPath ? (
            <Button variant="outline" size="sm" asChild>
              <Link
                href={estimate.staffPreviewPath}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Eye className="h-4 w-4" />
                Preview customer view
              </Link>
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void persistActiveOptionFields().then(() => setPresentOpen(true));
            }}
            disabled={saving || locked}
          >
            <Presentation className="h-4 w-4" />
            Present
          </Button>
          <Button variant="outline" size="sm" onClick={() => setSendDialogOpen(true)} disabled={saving}>
            <Send className="h-4 w-4" />
            Send
          </Button>
          {estimate.financingUrl && hasPermanentLightingOption(estimate) ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void sendFinancingText()}
              disabled={saving || financingSending}
            >
              {financingSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Banknote className="h-4 w-4" />
              )}
              Send financing link
            </Button>
          ) : null}
          {!viewingOther && estimate.status === "APPROVED" ? (
            <Button
              variant="default"
              size="sm"
              onClick={() => openPostApproval("today")}
              disabled={saving}
            >
              Complete Today
            </Button>
          ) : null}
          {scheduleAllowed ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => openPostApproval("schedule")}
              disabled={saving}
            >
              Schedule Visit
            </Button>
          ) : null}
          {!viewingOther && (scheduleAllowed || estimate.status === "CONVERTED") ? (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={() => setInvoiceDialogOpen(true)}
            >
              <FileText className="h-4 w-4" />
              Invoice / Take Payment
            </Button>
          ) : null}
          {canDelete && ["DRAFT", "SENT", "APPROVED"].includes(estimate.status) ? (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive hover:text-destructive"
              onClick={() => setDeclineOpen(true)}
              disabled={saving}
            >
              <Ban className="h-4 w-4" />
              Decline
            </Button>
          ) : null}
          {canDelete ? (
            <Button variant="destructive" size="sm" onClick={() => setDeleteOpen(true)} disabled={saving}>
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          ) : null}
        </div>
      </div>

      {viewingOther ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
          {recordedOption ? (
            <>This option was not selected. <button className="font-semibold underline" onClick={() => setActiveOptionId(recordedOption.id)}>
              View the recorded option ({recordedOption.displayNumber})
            </button></>
          ) : "No matching approval was found. Verify the signed option before scheduling."}
        </div>
      ) : estimate.status === "APPROVED" || estimate.status === "CONVERTED" ? (
        <div className="flex items-center gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900">
          <CheckCircle2 className="h-7 w-7 shrink-0 text-emerald-600" />
          <div>
            <p className="font-semibold">
              {estimate.status === "CONVERTED" ? "Estimate converted" : "Estimate approved"}
            </p>
            <p className="text-sm text-emerald-800/80">
              {estimate.signedAt
                ? `Customer signed ${format(new Date(estimate.signedAt), "MMM d, yyyy h:mm a")}`
                : estimate.employeeApproval ? `Approved by employee ${estimate.employeeApproval.employeeName} without signature` : "Estimate approved"}
            </p>
          </div>
        </div>
      ) : null}

      {!viewingOther && estimate.status === "SENT" ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          {estimate.signedAt
            ? `Customer signed ${format(new Date(estimate.signedAt), "MMM d, yyyy h:mm a")} — collect a full or partial payment, send an invoice, or save a card to finish approval.`
            : "Waiting for customer approval — this page updates automatically when they sign."}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base">Options</CardTitle>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    saving ||
                    locked || !activeOptionId ||
                    estimate.options.length >= MAX_ESTIMATE_OPTIONS
                  }
                  onClick={() => addOption("duplicate")}
                >
                  <Copy className="h-4 w-4" />
                  Duplicate current
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locked || saving || estimate.options.length >= MAX_ESTIMATE_OPTIONS}
                  onClick={() => addOption("fresh")}
                >
                  <Plus className="h-4 w-4" />
                  New blank
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                {estimate.options.length} of {MAX_ESTIMATE_OPTIONS} options
              </p>
              <div className="flex flex-wrap gap-2">
                {estimate.options.map((option) => {
                  const selected = option.id === activeOption?.id;
                  const approved = option.id === estimate.selectedOptionId &&
                    Boolean(estimate.signedAt || estimate.employeeApproval || ["APPROVED", "CONVERTED"].includes(estimate.status));
                  return (
                    <button
                      key={option.id}
                      type="button"
                      onClick={() => selectOption(option.id)}
                      className={`rounded-md border px-3 py-2 text-left text-sm transition-colors ${
                        selected
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "hover:bg-muted/60"
                      }`}
                    >
                      <div
                        className={`flex items-center gap-1.5 font-semibold ${selected ? "text-primary" : ""}`}
                      >
                        {option.label}
                        {approved ? (
                          <Badge className="border-emerald-200 bg-emerald-100 text-emerald-800 hover:bg-emerald-100">
                            <CheckCircle2 className="mr-1 h-3 w-3" />
                            Approved
                          </Badge>
                        ) : null}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {option.displayNumber} · {formatCurrency(option.total)}
                      </div>
                    </button>
                  );
                })}
              </div>
              {activeOption ? (
                <div className="space-y-2 rounded-md border p-3">
                  <label className="text-xs font-medium text-muted-foreground">Option name</label>
                  <Input
                    value={activeOption.label}
                    onChange={(e) => {
                      const label = e.target.value;
                      setEstimate((prev) =>
                        prev
                          ? {
                              ...prev,
                              options: prev.options.map((option) =>
                                option.id === activeOption.id ? { ...option, label } : option
                              ),
                            }
                          : prev
                      );
                    }}
                    onBlur={async (e) => {
                      await fetch(`/api/estimates/${estimateId}/options`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ optionId: activeOption.id, label: e.target.value }),
                      });
                    }}
                    placeholder="Option name"
                  />
                  <label className="text-xs font-medium text-muted-foreground">Notes for AI</label>
                  <p className="text-[11px] leading-snug text-muted-foreground">
                    Staff only. Helps write the homeowner description and pick a photo. Not shown to
                    the customer.
                  </p>
                  <textarea
                    className="min-h-[72px] w-full rounded-md border bg-transparent px-3 py-2 text-sm"
                    value={activeOption.internalNotes ?? ""}
                    placeholder="Optional context for this option (scope, materials, what to highlight, photo cues…)"
                    onChange={(e) => {
                      const internalNotes = e.target.value;
                      setEstimate((prev) =>
                        prev
                          ? {
                              ...prev,
                              options: prev.options.map((option) =>
                                option.id === activeOption.id ? { ...option, internalNotes } : option
                              ),
                            }
                          : prev
                      );
                    }}
                    onBlur={async (e) => {
                      await fetch(`/api/estimates/${estimateId}/options`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          optionId: activeOption.id,
                          internalNotes: e.target.value,
                        }),
                      });
                    }}
                  />
                  <label className="text-xs font-medium text-muted-foreground">
                    Customer description
                  </label>
                  <textarea
                    className="min-h-[72px] w-full rounded-md border bg-transparent px-3 py-2 text-sm"
                    value={activeOption.description ?? ""}
                    placeholder="Shown to the customer. Leave blank to let Present write this."
                    onChange={(e) => {
                      const description = e.target.value;
                      setEstimate((prev) =>
                        prev
                          ? {
                              ...prev,
                              options: prev.options.map((option) =>
                                option.id === activeOption.id ? { ...option, description } : option
                              ),
                            }
                          : prev
                      );
                    }}
                    onBlur={async (e) => {
                      await fetch(`/api/estimates/${estimateId}/options`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          optionId: activeOption.id,
                          description: e.target.value,
                        }),
                      });
                    }}
                  />
                </div>
              ) : null}
              {!locked && activeOption && estimate.options.length > 1 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-destructive"
                  disabled={saving}
                  onClick={() => removeOption(activeOption.id)}
                >
                  <Trash2 className="h-4 w-4" />
                  Delete {activeOption.displayNumber}
                </Button>
              ) : null}
            </CardContent>
          </Card>

          {estimate.designProjectId ? (
            <EstimateDesignSection
              estimateId={estimate.id}
              designProjectId={estimate.designProjectId}
              designVersionId={estimate.designVersionId ?? null}
              designExportMetadata={estimate.designExportMetadata ?? null}
              designInternalBom={(estimate.designInternalBom as EstimateData["designInternalBom"]) ?? null}
              estimatedManHours={estimate.estimatedManHours ?? null}
              installDurationDays={estimate.installDurationDays ?? null}
              needsScheduling={estimate.needsScheduling ?? false}
              premiumOptionTotal={estimate.premiumOptionTotal ?? null}
              onUpdated={() => {
                fetch(`/api/estimates/${estimateId}`)
                  .then((r) => r.json())
                  .then((data) => setEstimate(data))
                  .catch(() => {});
              }}
            />
          ) : null}

          {estimate.designExportMetadata &&
          (estimate.designExportMetadata as Record<string, unknown>).source ===
            "holiday-lighting-quote" ? (
            <HolidayLightingPlanSection
              designExportMetadata={estimate.designExportMetadata as Record<string, unknown>}
              mode="installer"
              estimateId={estimate.id}
              estimateOptionId={activeOption?.id}
              optionLetter={activeOption?.letter}
              editable={canEditEstimateHolidayLightingSpecs(session?.user?.role)}
              onMetadataUpdated={(designExportMetadata) =>
                setEstimate((current) =>
                  current ? { ...current, designExportMetadata } : current
                )
              }
              priceField={
                activeOption?.label?.toLowerCase().includes("lease")
                  ? "leaseTotal"
                  : "purchaseTotal"
              }
              title="Holiday lighting layout"
              description="Color-coded strands with label, cost, and linear feet including error margin (same map installers see)."
            />
          ) : null}

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base">
                Line items
                {activeOption ? (
                  <span className="ml-2 text-sm font-normal text-muted-foreground">
                    ({activeOption.displayNumber})
                  </span>
                ) : null}
              </CardTitle>
              {!locked && activeOption && estimate.status==="DRAFT" && <FullInstallation estimateId={estimateId} optionId={activeOption.id} refresh={load}/>}
              <Button variant="outline" size="sm" onClick={() => setPickerOpen(true)} disabled={saving}>
                Add item
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {optionLineItems.length === 0 && !planLine ? (
                <p className="text-sm text-muted-foreground">No line items yet.</p>
              ) : (
                optionLineItems.map((item) => (
                  <div key={item.id} className="flex items-center justify-between rounded-md border p-3 text-sm">
                    <div>
                      {item.imageUrl && <img src={item.imageUrl} className="float-left mr-3 h-14 w-14 rounded-lg object-cover" alt=""/>}
                      <div className="font-medium">{item.name}</div>
                      {item.sku && <small>{item.sku} · {item.description}</small>}
                      <div className="text-muted-foreground">
                        {formatEstimateLineQtyPrice({
                          quantity: item.quantity,
                          unitPrice: item.unitPrice,
                          unit: item.unit,
                          currency: formatCurrency,
                        })}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{formatCurrency(item.total)}</span>
                      <Button variant="ghost" size="icon" onClick={() => removeLineItem(item.id)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))
              )}
              {planLine && <div className="rounded-md border p-3"><PlanRow plan={planLine} /></div>}
              <div className="border-t pt-3 text-sm">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatCurrency(optionSubtotal)}</span>
                </div>
                {optionDiscountTotal > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Discounts</span>
                    <span>-{formatCurrency(optionDiscountTotal)}</span>
                  </div>
                )}
                <div className="flex justify-between font-semibold">
                  <span>{planLine ? "One-time total" : "Total"}</span>
                  <span>{formatCurrency(optionTotal)}</span>
                </div>
                {planLine && <PlanTotal plan={planLine} />}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Discounts</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={addDiscount} className="grid gap-2 sm:grid-cols-[1fr_100px_120px_auto]">
                <Input value={discountLabel} onChange={(e) => setDiscountLabel(e.target.value)} placeholder="Label" />
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  placeholder="Amount"
                  required
                />
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as "PERCENT" | "FIXED")}
                  className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
                >
                  <option value="FIXED">Fixed ($)</option>
                  <option value="PERCENT">Percent (%)</option>
                </select>
                <Button type="submit" disabled={saving}>
                  Add
                </Button>
              </form>
              {optionDiscounts.map((d) => (
                <div key={d.id} className="flex items-center justify-between rounded-md border p-3 text-sm">
                  <span>
                    {d.label ?? "Discount"} — {d.type === "PERCENT" ? `${d.amount}%` : formatCurrency(d.amount)}
                  </span>
                  <Button variant="ghost" size="icon" onClick={() => removeDiscount(d.id)}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Notes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form onSubmit={addNote} className="flex gap-2">
                <Input value={noteBody} onChange={(e) => setNoteBody(e.target.value)} placeholder="Add a note..." />
                <Button type="submit">Add</Button>
              </form>
              {estimate.notes.map((note) => (
                <div key={note.id} className="rounded-md border p-3 text-sm">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {note.author?.name ?? "Unknown"} ·{" "}
                      {format(new Date(note.createdAt), "MMM d, yyyy h:mm a")}
                    </p>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        aria-label="Edit note"
                        disabled={noteActionId === note.id}
                        onClick={() => {
                          setEditingNoteId(note.id);
                          setEditNoteBody(note.body);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 text-destructive hover:text-destructive"
                        aria-label="Delete note"
                        disabled={noteActionId === note.id}
                        onClick={() => void removeNote(note.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                  {editingNoteId === note.id ? (
                    <div className="mt-2 space-y-2">
                      <textarea
                        value={editNoteBody}
                        onChange={(event) => setEditNoteBody(event.target.value)}
                        rows={3}
                        className="w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setEditingNoteId(null);
                            setEditNoteBody("");
                          }}
                        >
                          Cancel
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={!editNoteBody.trim() || noteActionId === note.id}
                          onClick={() => void updateNote(note.id)}
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 whitespace-pre-wrap">{note.body}</p>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
              <CardTitle className="text-base">Attachments</CardTitle>
              <label className="cursor-pointer">
                <Button variant="outline" size="sm" asChild>
                  <span>
                    <Upload className="h-4 w-4" />
                    Upload
                  </span>
                </Button>
                <input
                  type="file"
                  className="hidden"
                  accept="image/*,application/pdf"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) uploadAttachment(file);
                  }}
                />
              </label>
            </CardHeader>
            <CardContent>
              {estimate.attachments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No attachments.</p>
              ) : (
                <div className="space-y-2">
                  {estimate.attachments.map((a) => (
                    <a
                      key={a.id}
                      href={blobProxyUrl(a.blobUrl) ?? a.blobUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center gap-2 rounded-md border p-3 text-sm hover:bg-muted/50"
                    >
                      <FileText className="h-4 w-4" />
                      {a.fileName}
                    </a>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Customer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <Link href={`/customers/${estimate.customer.id}`} className="font-medium text-primary hover:underline">
                <CustomerNameWithBadge
                  name={estimate.customer.name}
                  doNotService={estimate.customer.doNotService}
                />
              </Link>
              {estimate.customer.phone && (
                <p>{formatPhoneDisplay(estimate.customer.phone)}</p>
              )}
              {estimate.customer.email && <p>{estimate.customer.email}</p>}
              {estimate.property && (
                <p className="text-muted-foreground">
                  {estimate.property.name}
                  {estimate.property.address ? ` — ${estimate.property.address}` : ""}
                </p>
              )}
            </CardContent>
          </Card>

          {!viewingOther && <Card id="estimate-signature">
            <CardHeader>
              <CardTitle className="text-base">Signature</CardTitle>
            </CardHeader>
            <CardContent>
              {estimate.signatureBlobUrl ? (
                <div className="space-y-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={blobProxyUrl(estimate.signatureBlobUrl)}
                    alt="Customer signature"
                    className="max-w-full rounded border"
                  />
                  {estimate.signedAt && (
                    <p className="text-xs text-muted-foreground">
                      Signed {format(new Date(estimate.signedAt), "MMM d, yyyy h:mm a")}
                    </p>
                  )}
                </div>
              ) : (
                locked ? <p>No signature image recorded.</p> : <SignaturePad onSave={saveSignature} saving={saving} />
              )}
              {!locked && !estimate.signatureBlobUrl ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  A signature is required before this estimate can be approved.
                </p>
              ) : null}
            </CardContent>
          </Card>}

          {!viewingOther && estimate.status === "APPROVED" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Next step</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                <Button
                  className="w-full"
                  onClick={() => openPostApproval("today")}
                  disabled={saving}
                >
                  Complete Today
                </Button>
                <Button
                  className="w-full"
                  variant="outline"
                  onClick={() => openPostApproval("schedule")}
                  disabled={saving}
                >
                  Schedule Visit
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      {declineOpen ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close"
            onClick={() => setDeclineOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
            <h2 className="text-lg font-semibold">
              {estimate.status === "APPROVED" ? "Decline approved estimate?" : "Decline estimate?"}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              The estimate will be closed and the customer will no longer be able to approve it
              through the estimate link. Any existing signature and approval timestamp will remain
              in the audit history.
            </p>
            {estimate.visit || estimate.status === "APPROVED" ? (
              <p className="mt-2 text-sm text-muted-foreground">
                This does not cancel a linked visit or invoice.
              </p>
            ) : null}
            <div className="mt-6 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeclineOpen(false)}
                disabled={declining}
              >
                Keep estimate
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={() => void declineEstimate()}
                disabled={declining}
              >
                {declining ? "Declining..." : "Decline estimate"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteOpen ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            aria-label="Close"
            onClick={() => setDeleteOpen(false)}
          />
          <div className="relative z-10 w-full max-w-md rounded-lg border bg-background p-6 shadow-lg">
            <h2 className="text-lg font-semibold">Delete estimate?</h2>
            <p className="mt-2 text-sm text-muted-foreground">
              This will permanently delete this estimate for {estimate.customer.name}. This cannot be
              undone.
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)} disabled={deleting}>
                Cancel
              </Button>
              <Button type="button" variant="destructive" onClick={deleteEstimate} disabled={deleting}>
                {deleting ? "Deleting..." : "Delete estimate"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <EstimatePostApprovalDialog
        open={postApprovalOpen && scheduleAllowed}
        estimateId={estimateId}
        estimateTotal={optionTotal}
        linkedVisitId={estimate.visit?.id ?? null}
        optionId={activeOptionId}
        customerEmail={estimate.customer.email}
        customerPhone={estimate.customer.phone}
        initialMode={postApprovalMode}
        onClose={() => setPostApprovalOpen(false)}
        onConverted={() => {
          void load();
        }}
      />

      <EstimatePresentMode
        estimateId={estimateId}
        open={presentOpen}
        onClose={(data) => {
          setPresentOpen(false);
          if (data) void load();
        }}
        onSaveAndSend={(data) => {
          setPresentOpen(false);
          setEstimate(data as EstimateData);
          setSendDialogOpen(true);
        }}
        onRequestSignature={(optionId, data) => {
          setPresentOpen(false);
          setEstimate(data as EstimateData);
          setActiveOptionId(optionId);
          toast.success("Option selected. Collect the customer signature below.");
          document.getElementById("estimate-signature")?.scrollIntoView({ behavior: "smooth" });
        }}
      />

      <EstimateSendDialog
        open={sendDialogOpen}
        estimateId={estimateId}
        onClose={() => setSendDialogOpen(false)}
        onSent={() => {
          void load();
        }}
      />

      <EstimateInvoiceDialog
        open={invoiceDialogOpen && !viewingOther}
        estimateId={estimateId}
        estimateNumber={activeOption?.displayNumber ?? estimate.estimateNumber}
        customerName={estimate.customer.name}
        customerEmail={estimate.customer.email}
        customerPhone={estimate.customer.phone}
        onClose={() => setInvoiceDialogOpen(false)}
        onSent={() => {
          void load();
        }}
      />

      <ItemPicker plans={<>{!locked && activeOption && estimate.status==="DRAFT" && <FullInstallation estimateId={estimateId} optionId={activeOption.id} refresh={async()=>{await load();setPickerOpen(false)}}/>}<PlanPicker id={estimateId} open close={()=>setPickerOpen(false)}/></>} open={pickerOpen} onClose={() => setPickerOpen(false)} onSelect={addLineItem} />
    </div>
  );
}
