"use client";

import { useEffect, useId, useState } from "react";
import { ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ModalPortal } from "@/components/ui/ModalPortal";

type Props = {
  invoiceId: string;
  invoiceNumber: string;
  onClose: () => void;
};

type Preview = { url: string; etag: string; recipient: string };

export function InvoiceReceiptDialog({ invoiceId, invoiceNumber, onClose }: Props) {
  const titleId = useId();
  const [sms, setSms] = useState(false);
  const endpoint = `/api/invoices/${encodeURIComponent(invoiceId)}/receipt?channel=${sms ? "sms" : "email"}`;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewOpened, setPreviewOpened] = useState(false);
  const [revision, setRevision] = useState(0);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function loadPreview() {
      try {
        const res = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? "Could not load the receipt preview");
        }
        const etag = res.headers.get("etag");
        const recipient = res.headers.get("x-receipt-recipient");
        if (!etag || !recipient) throw new Error("Could not load the receipt preview");
        const pdf = await res.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(pdf);
        setPreview({ url: objectUrl, etag, recipient: decodeURIComponent(recipient) });
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load the receipt preview");
      }
    }
    void loadPreview();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [endpoint, revision]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !sending) onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, sending]);

  async function sendReceipt() {
    if (!preview || !previewOpened || sending) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "If-Match": preview.etag },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if ([400, 404, 412].includes(res.status)) {
          setPreview(null);
          setPreviewOpened(false);
        }
        setError(data.error ?? "Could not send the receipt");
        return;
      }
      toast.success(`Receipt sent to ${preview.recipient}`);
      onClose();
    } catch {
      setError("Could not send the receipt");
    } finally {
      setSending(false);
    }
  }

  return (
    <ModalPortal>
      <div className="fixed inset-0 z-[300] flex items-center justify-center p-4">
        <button
          type="button"
          aria-label="Close receipt preview"
          className="absolute inset-0 bg-black/50"
          disabled={sending}
          onClick={onClose}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="relative z-10 max-h-[90dvh] overflow-y-auto w-full max-w-lg space-y-4 rounded-lg border border-border bg-white p-5 shadow-lg"
        >
          <h2 id={titleId} className="text-lg font-semibold">Receipt for invoice {invoiceNumber}</h2>
          <div className="flex gap-2">{[false,true].map(text => <Button key={String(text)} disabled={sending}
            variant={sms === text ? "default" : "outline"} aria-pressed={sms === text}
            onClick={() => { if (text !== sms) { setPreview(null); setError(null); setPreviewOpened(false); setSms(text); } }}>
            {text ? "Itemized text" : "PDF by email"}</Button>)}</div>
          {preview ? (
            <>
              <p className="break-words text-sm text-muted-foreground">
                Review the {sms ? "text message" : "itemized PDF"}, then {sms ? "text the itemized details to" : "email it to"} <strong>{preview.recipient}</strong>.
              </p>
              <Button variant="outline" asChild>
                <a href={preview.url} target="_blank" rel="noopener noreferrer" onClick={() => setPreviewOpened(true)}>
                  {sms ? "Preview text message" : "Preview receipt PDF"} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              </Button>
            </>
          ) : error ? (
            <Button type="button" variant="outline" onClick={() => {
              setError(null);
              setRevision((value) => value + 1);
            }}>
              Reload preview
            </Button>
          ) : <p role="status" className="text-sm text-muted-foreground">Preparing receipt preview…</p>}
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" disabled={sending} onClick={onClose}>Cancel</Button>
            <Button type="button" disabled={!previewOpened || sending} onClick={() => void sendReceipt()}>
              {sending ? "Sending…" : "Send receipt"}
            </Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
