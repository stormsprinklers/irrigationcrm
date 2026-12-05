"use client";

import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";

export function AdsReportExport({ rangeQuery }: { rangeQuery: string }) {
  const href = (format: "pdf" | "csv") => {
    const params = new URLSearchParams(rangeQuery);
    params.set("format", format);
    return `/api/marketing/reports/ads?${params.toString()}`;
  };
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline" asChild>
        <a href={href("pdf")}>
          <Download className="mr-1 h-4 w-4" />
          Report PDF
        </a>
      </Button>
      <Button size="sm" variant="outline" asChild>
        <a href={href("csv")}>
          <Download className="mr-1 h-4 w-4" />
          Report CSV
        </a>
      </Button>
    </div>
  );
}

