"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ContentArea } from "@/components/layout/ContentArea";
import { PageHeader } from "@/components/layout/PageHeader";
import { CampaignTemplatePicker } from "@/components/marketing/CampaignTemplatePicker";
import { CampaignWizard } from "@/components/marketing/CampaignWizard";
import { getCampaignTemplate } from "@/lib/marketing/campaign-templates";

export default function NewMarketingCampaignPage() {
  const router = useRouter();
  const [blast, setBlast] = useState(false);
  const [edited, setEdited] = useState(false);
  const [templateId, setTemplateId] = useState("sprinkler-winterization-2026");
  const template = templateId === "blank" ? null : getCampaignTemplate(templateId);

  return (
    <ContentArea className="max-w-none">
      <PageHeader
        breadcrumb={["Marketing", "Campaigns", "New"]}
        title="New campaign"

      />
      <label className="block text-sm font-medium">Campaign type
        <select className="ml-3 rounded border p-2" value={blast ? "once" : "sequence"} onChange={e => {
          if (edited && !window.confirm("Change campaign type and discard unsaved edits?")) return;
          setEdited(false);
          setBlast(e.target.value === "once");
        }}>
          <option value="sequence">Sequence</option>
          <option value="once">One-time message</option>
        </select>
      </label>
      {!blast && <CampaignTemplatePicker value={templateId} onChange={next => {
        if (next === templateId) return;
        if (edited && !window.confirm("Replace this draft with another template? Unsaved edits will be lost.")) return;
        setEdited(false);
        setTemplateId(next);
      }} />}
      <CampaignWizard
        key={blast ? "once" : templateId}
        onEdit={() => setEdited(true)}
        initial={blast ? { type: "BLAST", channel: "SMS" } : template?.initial}
        onSaved={(id) => router.push(`/marketing/campaigns/${id}`)}
        onDraftCreated={(id) => router.replace(blast ? `/marketing/campaigns/${id}` : `/marketing/campaigns/${id}/edit`)}
      />
    </ContentArea>
  );
}
