import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getSearchConsoleAccessToken, querySearchAnalytics } from "@/lib/google-search-console/client";
import { compareRows, ranges, terms } from "@/lib/local-seo/city-comparison";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const user = await requireSessionUser().catch(() => null);
  if (!user) return unauthorizedResponse();
  const companyId = user.companyId;
  const company = await prisma.company.findUnique({
    where: { id: companyId }, select: { googleSearchConsoleSiteUrl: true, websiteBaseUrl: true }
  });
  const site = company?.googleSearchConsoleSiteUrl;
  if (site !== "sc-domain:stormsprinklers.com" || !/^https:\/\/(www\.)?stormsprinklers\.com\/?$/.test(company?.websiteBaseUrl ?? "")) {
    return NextResponse.json(null);
  }
  const locations = await prisma.localSeoTargetCity.findMany({
    where: { companyId, targetType: "City", countryCode: "US" }, select: { name: true }, orderBy: { name: "asc" }
  });
  const cities = locations.map(c => c.name);
  if (!cities.length) return NextResponse.json(null);
  const latest = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
  const end = request.nextUrl.searchParams.get("end") || latest;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || !Number.isFinite(Date.parse(end)) ||
      new Date(end).toISOString().slice(0, 10) !== end || end > latest || Date.parse(end) < Date.now() - 420 * 86400000) {
    return NextResponse.json({ error: "Choose a valid end date within the last 420 days, at least four days ago." }, { status: 400 });
  }
  try {
    const token = await getSearchConsoleAccessToken(companyId);
    const periods = ranges(end);
    const prefix = "^(" + terms.join("|") + ")";
    const results = await Promise.all(periods.map(async period => {
      async function load(page: boolean) {
        const filters = [
          { dimension: "country", operator: "equals", expression: "usa" },
          { dimension: "query", operator: "includingRegex", expression: prefix + (page ? "( near me)?$" : " [a-z -]+$") }
        ];
        if (page) filters.push({ dimension: "page", operator: "contains", expression: "/sprinkler-repair-installation/" });
        const res = await querySearchAnalytics(token, site!, {
          ...period, type: "web", dataState: "final", rowLimit: 25000,
          dimensions: page ? ["query", "device", "page"] : ["query", "device"],
          dimensionFilterGroups: [{ filters }]
        });
        if (res.rows?.length === 25000) throw new Error("Incomplete report");
        return res.rows ?? [];
      }
      const [named, pages] = await Promise.all([load(false), load(true)]);
      return compareRows(cities, named, pages);
    }));
    return NextResponse.json({ cities, periods, latest, results }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load the full report. Check Radar’s Search Console connection or retry." }, { status: 502 });
  }
}
