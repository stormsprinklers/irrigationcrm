import { NextRequest, NextResponse } from "next/server";
import { forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { canAccessMobileApp } from "@/lib/employees";
import { checklistTemplateInclude, serializeChecklistTemplate } from "@/lib/checklists/queries";
import { prisma } from "@/lib/prisma";

/** Read-only catalog for staff assigning a checklist; settings remain restricted. */
export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    if (!canAccessMobileApp(user.role)) return forbiddenResponse();
    const templates = await prisma.checklistTemplate.findMany({
      where: { companyId: user.companyId, active: true },
      include: checklistTemplateInclude,
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    return NextResponse.json(templates.map(serializeChecklistTemplate));
  } catch {
    return unauthorizedResponse();
  }
}
