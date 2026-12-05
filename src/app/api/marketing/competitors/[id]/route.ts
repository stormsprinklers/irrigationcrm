import { NextRequest, NextResponse } from "next/server";
import { notFoundResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

export async function DELETE(_: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const competitor = await prisma.competitorBrand.findFirst({
      where: { id, companyId: user.companyId },
      select: { id: true },
    });
    if (!competitor) return notFoundResponse("Competitor not found");
    await prisma.competitorBrand.update({ where: { id }, data: { isActive: false } });
    return NextResponse.json({ ok: true });
  } catch {
    return unauthorizedResponse();
  }
}
