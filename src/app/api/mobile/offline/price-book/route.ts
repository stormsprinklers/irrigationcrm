import { NextRequest, NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { listItems } from "@/lib/price-book/queries";

export async function GET(request: NextRequest) {
  let user;
  try { user = await requireSessionUser(request); } catch { return unauthorizedResponse(); }
  const take = 100;
  const rows = await listItems({
    companyId: user.companyId, take, offlineAfter: request.nextUrl.searchParams.get("after"),
  });
  const items = rows.map(({ id, categoryId, category, name, type, description, sku, unit, unitPrice,
    lastCalculatedPrice, pricingMode, priceBreakdown, sortOrder }) =>
    ({ id, categoryId, category, name, type, description, sku, unit, unitPrice,
      lastCalculatedPrice, pricingMode, priceBreakdown, sortOrder }));
  return NextResponse.json({ items, next: rows.length === take ? rows[take - 1].id : null },
    { headers: { "Cache-Control": "private, no-store" } });
}
