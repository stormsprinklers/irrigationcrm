import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { buildCompetitorCsv } from "@/lib/marketing/competitor-csv";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const competitors = await prisma.competitorBrand.findMany({
      where: { companyId: user.companyId, isActive: true },
      include: {
        profiles: {
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
          include: {
            snapshots: { orderBy: { capturedAt: "desc" } },
            services: { orderBy: { name: "asc" } },
            reviews: { orderBy: { publishedAt: "desc" } },
          },
        },
        auditSnapshots: { orderBy: { capturedAt: "desc" } },
        backlinkSnapshots: { orderBy: { capturedAt: "desc" } },
      },
      orderBy: { createdAt: "asc" },
    });
    const date = new Date().toISOString().slice(0, 10);
    const auditRecords = competitors.map(({ companyId: _companyId, ...record }) => record);
    return new NextResponse(buildCompetitorCsv(auditRecords), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="competitor-analysis-${date}.csv"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Unable to export competitor audits", error);
    return NextResponse.json({ error: "Unable to export competitor audits" }, { status: 500 });
  }
}
