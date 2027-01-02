"use client";
import { SmsBudget } from "./SmsBudget";
import { useCompanyBrand } from "@/components/layout/CompanyBrandProvider";
import { overBudget, limitMessage } from "@/lib/marketing/sms-budget";

import { useEffect, useRef, useState } from "react";
import { format } from "date-fns";
import { toast } from "sonner";
import { CampaignFlowEditor } from "@/components/marketing/CampaignFlowEditor";
import { EmailCampaignEditor } from "@/components/marketing/EmailCampaignEditor";
import { InsertVariableButton, applyTokenToInput } from "@/components/communications/InsertVariableButton";
import { MergeTokenTextField } from "@/components/communications/MergeTokenTextField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  CampaignFlowNodeInput,
  CampaignFormState,
} from "@/lib/marketing/types";

type Props = {
  onEdit?: () => void;
  initial?: Partial<CampaignFormState> & { id?: string; status?: string };
  onSaved: (campaignId: string) => void;
  onDraftCreated?: (campaignId: string) => void;
};

function defaultTriggerNode(): CampaignFlowNodeInput {
  return {
    id: "tmp-trigger",
    type: "TRIGGER",
    sortOrder: 0,
    config: {
      kind: "manual_audience",
      priceBookItemIds: [],
      cities: [],
      formNoBookingDays: 7,
    },
  };
}

const defaultForm: CampaignFormState = {
  name: "",
  type: "DRIP",
  channel: "EMAIL",
  subject: "",
  bodyText: "",
  bodyHtml: "",
  aiPrompt: "",
  audienceFilters: {},
  dripSettings: { emailsPerDay: 50, smsPerDay: 50 },
  steps: [],
  flowNodes: [defaultTriggerNode()],
};

export function CampaignWizard({ initial, onSaved, onDraftCreated, onEdit }: Props) {
  const [saving, setSaving] = useState(false);
  const savedVersion = useRef<string | null>(null);
  const draftIdRef = useRef<string | null>(initial?.id ?? null);
  const finishing = useRef(false);
  const editVersion = useRef(0);
  const savingRef = useRef(false);
  const [form, setForm] = useState<CampaignFormState>({
    ...defaultForm,
    ...initial,
    type: initial?.type === "BLAST" ? "BLAST" : "DRIP",
    audienceFilters:
      initial?.audienceFilters &&
      typeof initial.audienceFilters === "object" &&
      !Array.isArray(initial.audienceFilters)
        ? initial.audienceFilters
        : {},
    dripSettings: {
      ...defaultForm.dripSettings,
      ...(initial?.dripSettings &&
      typeof initial.dripSettings === "object" &&
      !Array.isArray(initial.dripSettings)
        ? initial.dripSettings
        : {}),
    },
    steps: initial?.steps ?? [],
    flowNodes:
      initial?.flowNodes && initial.flowNodes.length > 0
        ? initial.flowNodes
        : initial?.id
          ? initial.flowNodes ?? []
          : [defaultTriggerNode()],
  });
  const existingStatus = initial?.status;
  const alreadyLive = existingStatus === "ACTIVE";
  const smsRef = useRef<HTMLTextAreaElement | HTMLInputElement>(null);
  const isBlast = form.type === "BLAST";
  const firstMessage = [...form.flowNodes]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .find((node) => node.type === "SEND_EMAIL" || node.type === "SEND_SMS");
  const newBlast = isBlast && !initial?.id;
  const [lists, setLists] = useState<{id: string; name: string; memberCount: number}[] | null>(null);
  const [listId, setListId] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!newBlast || failed) return;
    const controller = new AbortController();
    fetch("/api/contact-lists", { signal: controller.signal }).then(async res => {
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (!Array.isArray(data.lists)) throw new Error();
      if (!controller.signal.aborted) setLists(data.lists);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [newBlast, failed]);
  const channel = !isBlast && firstMessage
    ? firstMessage.type === "SEND_SMS" ? "SMS" : "EMAIL"
    : form.channel;

  function update<K extends keyof CampaignFormState>(key: K, value: CampaignFormState[K]) {
    editVersion.current += 1;
    onEdit?.();
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  const { brand } = useCompanyBrand();
  async function saveDraft(navigateToDraft = false) {
    if (savingRef.current) return null;
    if (isBlast ? channel === "SMS" && overBudget(brand.companyName, form.bodyText)
      : form.flowNodes.some(n => n.type === "SEND_SMS" && overBudget(brand.companyName, String(n.config.bodyText ?? "")))) {
      toast.error(limitMessage);
      return null;
    }
    if (!form.name.trim()) {
      toast.error("Campaign name is required");
      return null;
    }
    if (newBlast && (!listId || (channel === "EMAIL" && !form.subject.trim()))) {
      toast.error(!listId ? "Select a contact list" : "Enter an email subject");
      return null;
    }
    if (isBlast && !form.bodyText.trim() && (newBlast || form.channel === "SMS")) {
      toast.error("Message is required");
      return null;
    }
    if (!isBlast && form.flowNodes.length === 0 && form.steps.length === 0) {
      toast.error("Add at least one campaign step");
      return null;
    }

    const revision = editVersion.current;
    savingRef.current = true;
    setSaving(true);
    try {
      const existingId = draftIdRef.current;
      const payload = {
        name: form.name,
        type: isBlast ? "BLAST" : "DRIP",
        channel,
        subject: form.subject || null,
        bodyText: isBlast ? form.bodyText : form.bodyText || form.name,
        bodyHtml: form.bodyHtml || null,
        aiPrompt: form.aiPrompt || null,
        ...(newBlast ? { listId, listOnly: true } : isBlast ? {} : { audienceFilters: form.audienceFilters }),
        dripSettings: isBlast ? null : form.dripSettings,
        revision: isBlast ? undefined : form.flowNodes.length ? { nodes: form.flowNodes } : { steps: form.steps },
      };

      const url = existingId ? `/api/marketing/campaigns/${existingId}` : "/api/marketing/campaigns";
      const method = existingId ? "PATCH" : "POST";
      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Save failed");

      const id = (data.id ?? existingId) as string;
      if (!id) throw new Error("Could not confirm the campaign ID");
      draftIdRef.current = id;
      savedVersion.current = typeof data.updatedAt === "string" ? data.updatedAt : null;

      if (!isBlast && data.revisionSaved !== true) throw new Error("Could not confirm steps. Reload before activating.");
      if (editVersion.current !== revision) throw new Error("Changes made during save. Save again before continuing.");
      if (!isBlast && form.flowNodes.length) {
        if (!Array.isArray(data.nodes) || data.nodes.length !== form.flowNodes.length) throw new Error("Could not verify all steps.");
        setForm(prev => ({ ...prev, flowNodes: data.nodes }));
      }

      const audienceChanges = data.audienceReconciliation as
        | { added?: number; removed?: number; restored?: number }
        | null
        | undefined;
      const changedAudience =
        (audienceChanges?.added ?? 0) +
        (audienceChanges?.removed ?? 0) +
        (audienceChanges?.restored ?? 0);
      const addedToCampaign =
        (audienceChanges?.added ?? 0) + (audienceChanges?.restored ?? 0);
      toast.success(
        alreadyLive && changedAudience > 0
          ? `Campaign saved · ${addedToCampaign} added, ${
              audienceChanges?.removed ?? 0
            } removed`
          : existingId
            ? "Campaign saved"
            : "Draft saved"
      );
      if (!existingId && navigateToDraft) onDraftCreated?.(id);
      return id;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
      return null;
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function finish(action: "send" | "activate") {
    if (finishing.current) return;
    finishing.current = true;
    const id = await saveDraft();
    if (!id) { finishing.current = false; return; }

    setSaving(true);
    try {
      const endpoint =
        action === "activate"
          ? `/api/marketing/campaigns/${id}/activate`
          : `/api/marketing/campaigns/${id}/send`;
      if (!savedVersion.current) throw new Error("Reload the saved campaign before continuing.");
      const res = await fetch(endpoint, {
        method: "POST", headers: { "X-Campaign-Revision": savedVersion.current },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Action failed");
      toast.success(
        data.scheduledFor
          ? `Campaign activated. First messages send ${format(new Date(data.scheduledFor), "MMM d, yyyy 'at' h:mm a")}`
          : data.deferredForQuietHours
          ? "Campaign held until 8:00 AM local time (no sends between 9:00 PM and 8:00 AM)"
          : action === "activate"
            ? data.processed
              ? "Campaign activated and first messages sent"
              : "Campaign activated"
            : "Campaign sent"
      );
      onSaved(id);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      finishing.current = false;
      setSaving(false);
    }
  }

  if (isBlast) {
    return (
      <div className="space-y-4">
        {newBlast && <div className="flex flex-wrap items-center gap-3 text-sm">
          <label>Channel <select className="rounded border p-2" value={form.channel} disabled={saving} onChange={e => {
            if ((form.bodyText || form.subject) && !window.confirm("Switch channels and clear the message?")) return;
            update("channel", e.target.value as "EMAIL" | "SMS");
            update("bodyText", ""); update("bodyHtml", ""); update("subject", "");
          }}>
            <option value="SMS">SMS</option><option value="EMAIL">Email</option>
          </select></label>
          {failed ? <Button variant="outline" onClick={() => setFailed(false)}>Retry loading contact lists</Button> :
            <label>Contact list <select className="max-w-full rounded border p-2" disabled={!lists?.length || saving} value={listId}
              onChange={e => { setListId(e.target.value); onEdit?.(); editVersion.current++; }}>
              <option value="">{!lists ? "Loading…" : lists.length ? "Choose a list" : "No lists available"}</option>
              {lists?.map(list => <option key={list.id} value={list.id}>{list.name} ({list.memberCount})</option>)}
            </select></label>}
        </div>}
        <div className="space-y-4 rounded-lg border bg-white p-6">
          <div>
            <label className="text-sm font-medium">Campaign name</label>
            <Input className="mt-1" value={form.name} onChange={(e) => update("name", e.target.value)} />
          </div>
        </div>
        {form.channel === "EMAIL" ? (
          <EmailCampaignEditor
            subject={form.subject}
            bodyHtml={form.bodyHtml}
            bodyText={form.bodyText}
            aiPrompt={form.aiPrompt}
            onSubjectChange={(subject) => update("subject", subject)}
            onAiPromptChange={(aiPrompt) => update("aiPrompt", aiPrompt)}
            onBodyChange={(bodyHtml, bodyText) => {
              update("bodyHtml", bodyHtml);
              update("bodyText", bodyText);
            }}
            senderName={form.dripSettings.senderName}
            onSenderNameChange={(senderName) => update("dripSettings", { ...form.dripSettings, senderName })}
          />
        ) : (
          <div className="space-y-4 rounded-lg border bg-white p-6">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-medium">SMS message</label>
              <InsertVariableButton
                onInsert={(token) => {
                  const { next } = applyTokenToInput(smsRef.current, form.bodyText, token);
                  update("bodyText", next);
                }}
              />
            </div>
            <MergeTokenTextField
              ref={smsRef}
              className="mt-1 min-h-[140px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm"
              value={form.bodyText}
              onChange={(next) => update("bodyText", next)}
              placeholder="Your SMS message. Reply STOP to opt out will be appended."
            />
          <SmsBudget text={form.bodyText} />
            <p className="text-xs text-muted-foreground">
              Click a highlighted variable to set the text used when that customer info is missing.
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={() => { void saveDraft(true); }}>
            Save draft
          </Button>
          {alreadyLive || newBlast ? null : (
            <Button type="button" disabled={saving} onClick={() => finish("send")}>
              {saving ? "Sending..." : "Send now"}
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-12rem)] flex-col overflow-hidden rounded-lg border bg-white">
      <div className="flex shrink-0 flex-wrap items-end gap-3 border-b border-border px-4 py-3">
        <div className="min-w-[12rem] flex-1">
          <label className="text-xs font-medium text-muted-foreground">Campaign name</label>
          <Input
            className="mt-1 h-8"
            value={form.name}
            onChange={(e) => update("name", e.target.value)}
            placeholder="Spring follow-up"
          />
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => { void saveDraft(true); }}>
            Save draft
          </Button>
          {alreadyLive ? (
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={async () => {
                const id = await saveDraft();
                if (id) onSaved(id);
              }}
            >
              {saving ? "Saving..." : "Save changes"}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={saving || form.flowNodes.length === 0}
              onClick={() => finish("activate")}
            >
              {saving ? "Activating..." : "Activate campaign"}
            </Button>
          )}
        </div>
      </div>
      <div className="flex flex-1 flex-col">
        <CampaignFlowEditor
          nodes={form.flowNodes}
          onChange={(flowNodes) => update("flowNodes", flowNodes)}
          emailsPerDay={form.dripSettings.emailsPerDay ?? 50}
          smsPerDay={form.dripSettings.smsPerDay ?? 50}
          startAt={form.dripSettings.startAt}
          senderName={form.dripSettings.senderName}
          channel={channel}
          audienceFilters={form.audienceFilters}
          onAudienceChange={(audienceFilters) => update("audienceFilters", audienceFilters)}
          onSettingsChange={(dripSettings) => update("dripSettings", dripSettings)}
        />
      </div>
    </div>
  );
}
