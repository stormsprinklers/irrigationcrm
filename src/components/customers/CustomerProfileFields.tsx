import { marketingConsentLabel } from "@/lib/marketing/opt-out";
import { Badge } from "@/components/ui/badge";
import type { CustomerDTO } from "@/lib/customers/types";

export function ProfileDetail({
  label,
  value,
  actions,
}: {
  label: string;
  value: string | null;
  actions?: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="mt-1 flex items-center gap-1">
        <p className="text-sm">{value || "—"}</p>
        {actions}
      </div>
    </div>
  );
}

export function ConsentBadge({ value }: { value: boolean }) {
  const optedOut = Boolean(value);
  return (
    <Badge variant={optedOut ? "destructive" : "success"}>
      {marketingConsentLabel(optedOut)}
    </Badge>
  );
}

export function PipelineStageBadge({ stage }: { stage: CustomerDTO["pipelineStage"] }) {
  const label = stage
    ? {
        LEAD: "Lead",
        QUALIFIED: "Qualified Lead",
        CONVERTED: "Converted Lead",
        SOLD: "Sold",
        DISQUALIFIED: "Disqualified",
      }[stage]
    : "Not in pipeline";
  return (
    <Badge
      variant="outline"
      className={stage
        ? "border-blue-200 bg-blue-100 text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300"
        : "bg-muted text-muted-foreground"}
    >
      {label}
    </Badge>
  );
}
