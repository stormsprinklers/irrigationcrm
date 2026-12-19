"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { blobProxyUrl } from "@/lib/blob/urls";

export type Attachment = {
  id: string;
  blobUrl: string;
  fileName: string;
  mimeType: string;
};

type Props = {
  visitId: string;
  attachments: Attachment[];
  onUpdated: () => Promise<void>;
};

function attachmentUrl(file: Attachment) {
  return blobProxyUrl(file.blobUrl) ?? file.blobUrl;
}

export function isPhoto(file: Attachment) {
  return file.mimeType.startsWith("image/") || /\.(jpe?g|png|webp|gif|avif)$/i.test(file.fileName);
}

function Thumbnail({ file }: { file: Attachment }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-md bg-muted">
      {isPhoto(file) && !failed ? (
        // Private files require the current user's session.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={attachmentUrl(file)} alt="" loading="lazy" decoding="async"
          className="size-full object-cover" onError={() => setFailed(true)} />
      ) : <FileText className="size-6 text-muted-foreground" />}
    </span>
  );
}

function Preview({ file }: { file: Attachment }) {
  const src = attachmentUrl(file);
  const pdf = file.mimeType === "application/pdf" || /\.pdf$/i.test(file.fileName);
  const [pdfUrl, setPdfUrl] = useState<string>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!pdf || !navigator.pdfViewerEnabled) return;
    // The private file endpoint disallows framing. Only preview verified PDF bytes.
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      const res = await fetch(src, { signal: controller.signal });
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      if (await blob.slice(0, 5).text() !== "%PDF-") throw new Error();
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob.slice(0, blob.size, "application/pdf"));
      setPdfUrl(url);
    }
    load().catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [pdf, src]);

  if (!failed && isPhoto(file)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={file.fileName} className="max-h-full max-w-full object-contain"
      onError={() => setFailed(true)} />;
  }
  if (!failed && pdf && navigator.pdfViewerEnabled) {
    return pdfUrl ? <iframe src={pdfUrl} title={file.fileName} className="size-full border-0" />
      : <span role="status">Loading PDF…</span>;
  }
  return (
    <div className="space-y-3 text-center">
      <FileText className="mx-auto size-10" />
      <p>Preview unavailable. Download the file to view it.</p>
    </div>
  );
}

export function AttachmentViewer({ file, index, files, onSelect, onClose, downloadName }: {
  downloadName?: string;
  file: Attachment;
  index: number;
  files: Attachment[];
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    el.showModal();
    return () => {
      el.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  function move(offset: number) {
    onSelect(files[(index + offset + files.length) % files.length].id);
  }
  const arrow = "absolute top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full border border-white/30 bg-black/65 text-white hover:bg-black";
  return (
    <dialog ref={dialog} aria-label="Visit attachment viewer"
      className="fixed inset-0 m-auto h-dvh max-h-none w-screen max-w-none bg-neutral-950 p-0 text-white"
      onCancel={onClose}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        }
      }}>
      <div className="flex h-full flex-col px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex shrink-0 items-center gap-3 pb-3">
          <span aria-live="polite" className="min-w-0 flex-1 truncate text-sm">
            {index + 1} of {files.length} · {file.fileName}
          </span>
          <Button type="button" variant="secondary" className="h-11" onClick={onClose}>
            <X /> Close
          </Button>
        </div>
        <div className="relative min-h-0 flex-1">
          <div className="flex size-full items-center justify-center"
            onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <Preview key={file.id} file={file} />
          </div>
          {files.length > 1 && (
            <>
              <button type="button" className={arrow + " left-0"} aria-label="Previous attachment" onClick={() => move(-1)}>
                <ChevronLeft />
              </button>
              <button type="button" className={arrow + " right-0"} aria-label="Next attachment" onClick={() => move(1)}>
                <ChevronRight />
              </button>
            </>
          )}
        </div>
        <a className="mt-2 inline-flex min-h-10 items-center gap-2 self-center rounded-md px-3 text-sm hover:bg-white/10"
          href={attachmentUrl(file)} download={downloadName ?? file.fileName}>
          <Download className="size-4" /> Download
        </a>
      </div>
    </dialog>
  );
}

export function VisitAttachmentsSection({ visitId, attachments, onUpdated }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIndex = attachments.findIndex(file => file.id === selectedId);

  async function uploadFile(file: File) {
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`/api/visits/${visitId}/attachments`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const data = await res.json();
        toast.error(data.error ?? "Upload failed");
        return;
      }
      await onUpdated();
      toast.success("Attachment uploaded");
    } finally {
      setUploading(false);
    }
  }

  async function removeAttachment(attachmentId: string) {
    const res = await fetch(
      `/api/visits/${visitId}/attachments?attachmentId=${encodeURIComponent(attachmentId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      toast.error("Failed to remove attachment");
      return;
    }
    await onUpdated();
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
        <CardTitle className="text-base">Attachments</CardTitle>
        <Button
          variant="outline"
          size="sm"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          <Upload className="h-4 w-4" />
          Upload
        </Button>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) uploadFile(file);
            e.target.value = "";
          }}
        />
      </CardHeader>
      <CardContent>
        {attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">No attachments yet.</p>
        ) : (
          <div className="space-y-2">
            {attachments.map((attachment) => (
              <div
                key={attachment.id}
                className="flex items-center gap-2 rounded-md border p-2"
              >
                <button
                  type="button"
                  onClick={() => setSelectedId(attachment.id)}
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-md text-left text-sm hover:underline"
                >
                  <Thumbnail file={attachment} />
                  <span className="truncate">{attachment.fileName}</span>
                </button>
                <Button
                  type="button"
                  aria-label={`Remove ${attachment.fileName}`}
                  variant="ghost"
                  size="icon"
                  onClick={() => removeAttachment(attachment.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </CardContent>
      {selectedIndex >= 0 && (
        <AttachmentViewer file={attachments[selectedIndex]} files={attachments} index={selectedIndex}
          onSelect={setSelectedId} onClose={() => setSelectedId(null)} />
      )}
    </Card>
  );
}
