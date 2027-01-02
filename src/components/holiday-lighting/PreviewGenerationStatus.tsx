import { Check, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

export type PreviewGenerationPhase = "idle" | "generating" | "completed" | "partial" | "failed";

function PreviewProgressRing({
  progress,
  complete = false,
}: {
  progress: number;
  complete?: boolean;
}) {
  const radius = 16;
  const circumference = 2 * Math.PI * radius;
  const normalizedProgress = Math.min(1, Math.max(0, progress));

  return (
    <span
      className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center"
      role="progressbar"
      aria-label={complete ? "Preview generation completed" : "Estimated preview generation progress"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(normalizedProgress * 100)}
    >
      <svg className="h-10 w-10 -rotate-90" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r={radius} fill="none" strokeWidth="4" className="stroke-muted" />
        <circle
          cx="20"
          cy="20"
          r={radius}
          fill="none"
          strokeWidth="4"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - normalizedProgress)}
          className={cn(
            "transition-all duration-700 ease-out",
            complete ? "stroke-emerald-600" : "stroke-primary"
          )}
        />
      </svg>
      {complete ? (
        <Check className="absolute h-4 w-4 text-emerald-700" aria-hidden="true" />
      ) : (
        <Sparkles className="absolute h-3.5 w-3.5 text-primary" aria-hidden="true" />
      )}
    </span>
  );
}

export function PreviewGenerationStatus({
  phase,
  progress,
  message,
}: {
  phase: PreviewGenerationPhase;
  progress: number;
  message: string;
}) {
  if (phase === "idle") return null;
  const complete = phase === "completed" || phase === "partial";

  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-3 rounded-md border px-3 py-2",
        phase === "failed"
          ? "border-red-200 bg-red-50 text-red-900"
          : phase === "partial"
            ? "border-amber-200 bg-amber-50 text-amber-900"
            : phase === "completed"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-border bg-muted/30 text-foreground"
      )}
      role="status"
      aria-live="polite"
    >
      <PreviewProgressRing progress={progress} complete={complete} />
      <div className="min-w-0">
        <p className="text-sm font-semibold">
          {phase === "generating"
            ? "Generating AI previews"
            : phase === "completed"
              ? "Generation completed"
              : phase === "partial"
                ? "Generation completed with issues"
                : "Generation failed"}
        </p>
        <p className="text-xs opacity-80">{message}</p>
      </div>
    </div>
  );
}
