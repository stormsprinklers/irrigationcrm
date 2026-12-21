import { NextRequest, NextResponse } from "next/server";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { syncVisitChecklists, loadVisitChecklistsForValidation } from "@/lib/checklists/apply";
import { serializeVisitChecklist } from "@/lib/checklists/serialize";
import { prisma } from "@/lib/prisma";

import { requireFieldVisitAccess } from "@/lib/field/visit-guard";
import { canAccessMobileApp } from "@/lib/employees";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(_request);
    const { id } = await params;

    if (!canAccessMobileApp(user.role)) return forbiddenResponse();
    const access = await requireFieldVisitAccess(user, id);
    if (!access.ok) return access.response;

    await syncVisitChecklists(id, user.companyId);

    const [checklists, company] = await Promise.all([
      loadVisitChecklistsForValidation(id),
      prisma.company.findUnique({
        where: { id: user.companyId },
        select: { mergeVisitChecklists: true },
      }),
    ]);

    return NextResponse.json({
      mergeVisitChecklists: company?.mergeVisitChecklists ?? false,
      checklists: checklists.map(serializeVisitChecklist),
    });
  } catch {
    return unauthorizedResponse();
  }
}

/** Idempotently attach an active, same-company template without resetting responses. */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(request);
    if (!canAccessMobileApp(user.role)) return forbiddenResponse();
    const { id } = await params;
    const access = await requireFieldVisitAccess(user, id);
    if (!access.ok) return access.response;
    const body = await request.json();
    if (typeof body.templateId !== "string" || !body.templateId.trim()) {
      return badRequestResponse("templateId is required");
    }
    const template = await prisma.checklistTemplate.findFirst({
      where: { id: body.templateId, companyId: user.companyId, active: true },
      include: { items: { orderBy: { sortOrder: "asc" } } },
    });
    if (!template) return NextResponse.json({ error: "Template not found" }, { status: 404 });
    const checklist = await prisma.visitChecklist.upsert({
      where: { visitId_templateId: { visitId: id, templateId: template.id } },
      update: {},
      create: {
        visitId: id, templateId: template.id, name: template.name,
        requiredForCompletion: template.requiredForCompletion,
        items: { create: template.items.map(item => ({
          label: item.label, helpText: item.helpText, type: item.type,
          required: item.required, sortOrder: item.sortOrder,
          options: item.options ?? undefined, config: item.config ?? undefined,
        })) },
      },
      include: { items: { orderBy: { sortOrder: "asc" } } },
    });
    return NextResponse.json(serializeVisitChecklist(checklist));
  } catch {
    return unauthorizedResponse();
  }
}
