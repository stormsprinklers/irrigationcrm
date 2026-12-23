import { NextRequest, NextResponse } from "next/server";
import type { PriceBookItemType, PriceBookPricingMode, UserRole } from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getItem, listItems, upsertItemMaterials } from "@/lib/price-book/queries";
import { canManagePriceBook } from "@/lib/price-book/permissions";
import { recalculateItemPrice } from "@/lib/price-book/pricing";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const q = request.nextUrl.searchParams.get("q")?.trim();
    const categoryId = request.nextUrl.searchParams.get("categoryId") ?? undefined;
    const type = request.nextUrl.searchParams.get("type") as PriceBookItemType | null;
    const activeOnly = request.nextUrl.searchParams.get("activeOnly") !== "false";

    const items = await listItems({
      companyId: user.companyId,
      q: q ?? undefined,
      categoryId,
      type: type ?? undefined,
      activeOnly,
    });

    return NextResponse.json(items);
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canManagePriceBook(user.role as UserRole)) return forbiddenResponse();

    const body = await request.json();
    if (
      body.difficultyLevel != null &&
      ![1, 2, 3].includes(body.difficultyLevel)
    ) {
      return NextResponse.json({ error: "Difficulty must be 1, 2, or 3." }, { status: 400 });
    }

    if (!body.categoryId || !body.name) {
      return badRequestResponse("categoryId and name are required");
    }

    const category = await prisma.priceBookCategory.findFirst({
      where: { id: body.categoryId, companyId: user.companyId },
    });
    if (!category) return NextResponse.json({ error: "Category not found" }, { status: 404 });

    const type = (body.type ?? category.type) as PriceBookItemType;
    const pricingMode = (body.pricingMode ?? "MANUAL") as PriceBookPricingMode;

    const item = await prisma.priceBookItem.create({
      data: {
        categoryId: body.categoryId,
        type,
        name: String(body.name),
        description: body.description ?? null,
        sku: body.sku ?? null,
        difficultyLevel: type === "SERVICE" ? body.difficultyLevel ?? null : null,
        imageUrl: body.imageUrl ?? null,
        unitPrice: Number(body.unitPrice ?? 0),
        otherDirectCost: body.otherDirectCost == null ? null : Number(body.otherDirectCost),
        unitCost: body.unitCost != null ? Number(body.unitCost) : null,
        unit: body.unit ?? "each",
        taxable: Boolean(body.taxable),
        markupEnabled: Boolean(body.markupEnabled),
        laborRate: body.laborRate != null ? Number(body.laborRate) : null,
        laborRateId: body.laborRateId ?? null,
        laborHours: body.laborHours != null ? Number(body.laborHours) : null,
        pricingMode,
        trackMaterials: Boolean(body.trackMaterials),
        active: body.active ?? true,
        sortOrder: body.sortOrder ?? 0,
      },
    });

    if (type === "SERVICE" && Array.isArray(body.materials)) {
      await upsertItemMaterials(
        item.id,
        body.materials.map((m: { materialItemId: string; quantity?: number }) => ({
          materialItemId: m.materialItemId,
          quantity: Number(m.quantity ?? 1),
        }))
      );
    }

    await recalculateItemPrice(item.id);

    const full = await getItem(user.companyId, item.id);
    return NextResponse.json(full, { status: 201 });
  } catch {
    return unauthorizedResponse();
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canManagePriceBook(user.role as UserRole)) return forbiddenResponse();

    const body = await request.json().catch(() => null);
    const ids: string[] = Array.isArray(body?.ids)
      ? [
          ...new Set<string>(
            (body.ids as unknown[]).filter(
              (id: unknown): id is string => typeof id === "string" && id.length > 0
            )
          ),
        ]
      : [];

    if (ids.length === 0) return badRequestResponse("Select at least one price book item");
    if (ids.length > 500) return badRequestResponse("You can delete up to 500 items at a time");

    const result = await prisma.priceBookItem.deleteMany({
      where: {
        id: { in: ids },
        category: { companyId: user.companyId },
      },
    });

    return NextResponse.json({ ok: true, deleted: result.count });
  } catch {
    return unauthorizedResponse();
  }
}
