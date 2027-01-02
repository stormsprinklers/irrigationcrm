"use client";

import { useState } from "react";

export function CompactRowToggle({ label }: { label: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <button type="button" className="compact-toggle" aria-expanded={expanded}
      aria-label={(expanded ? "Hide details for " : "Show details for ") + label}
      onClick={() => setExpanded(value => !value)}>
      {expanded ? "Less" : "Details"}
    </button>
  );
}
