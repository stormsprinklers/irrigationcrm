import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import {
  loadMarketingReportDocument,
  type MarketingReportKind,
} from "@/lib/marketing/report-data";
import { buildMarketingReportCsv, buildMarketingReportPdf } from "@/lib/marketing/report-pdf";
import { parseMarketingReportRange } from "@/lib/marketing/report-range";
import { parseAdsDateRange } from "@/lib/marketing/ads-date-range";
import { loadAdsReportDocument } from "@/lib/marketing/ads-report-data";

export const runtime = "nodejs";

type Params = { params: Promise<{ kind: string }> };

function isReportKind(value: string): value is MarketingReportKind {
  return value === "seo" || value === "google-business";
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { kind } = await params;
    if (!isReportKind(kind) && kind !== "ads") {
      return NextResponse.json({ error: "Unknown marketing report" }, { status: 404 });
    }

    let document;
    let startDate: string;
    let endDate: string;
    let name: string;
    try {
      if (kind === "ads") {
        const range = parseAdsDateRange(request.nextUrl.searchParams);
        document = await loadAdsReportDocument(user.companyId, range);
        startDate = range.startDate;
        endDate = range.endDate;
        name = "paid-advertising-executive-report";
      } else {
        const range = parseMarketingReportRange(request.nextUrl.searchParams);
        document = await loadMarketingReportDocument(user.companyId, kind, range);
        startDate = range.startDate;
        endDate = range.endDate;
        name = kind === "seo" ? "seo-performance" : "google-business-profile";
      }
    } catch (error) {
      if (error instanceof Error && /date range|start date|end date|span up to|choose/i.test(error.message)) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }

    if (request.nextUrl.searchParams.get("format") === "csv") {
      const csv = buildMarketingReportCsv(document);
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}-${startDate}-to-${endDate}.csv"`,
          "Cache-Control": "private, no-store",
        },
      });
    }
    const pdf = buildMarketingReportPdf(document);
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name}-${startDate}-to-${endDate}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Could not build marketing report" },
      { status: 500 }
    );
  }
}

