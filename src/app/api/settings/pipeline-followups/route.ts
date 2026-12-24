import { overBudget, limitMessage } from "@/lib/marketing/sms-budget";
import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { canManageCustomers } from "@/lib/customers/permissions";
import { normalizePipelineFollowUpSettings } from "@/lib/customers/pipeline-followup-settings";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    if (!canManageCustomers(user.role)) return forbiddenResponse();
    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
      select: { timezone: true, pipelineFollowUpsEnabled: true, pipelineFollowUpsEnabledAt: true, pipelineFollowUpSettings: true },
    });
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    return NextResponse.json({
      enabled: company.pipelineFollowUpsEnabled,
      enabledAt: company.pipelineFollowUpsEnabledAt,
      timezone: company.timezone,
      settings: normalizePipelineFollowUpSettings(company.pipelineFollowUpSettings),
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Could not load pipeline settings" }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const user = await requireSessionUser(request);
    if (!canManageCustomers(user.role)) return forbiddenResponse();
    const body = await request.json();
    const enabled = body.enabled === true;
    const settings = normalizePipelineFollowUpSettings(body.settings);
    if (settings.senderUserId) {
      const sender = await prisma.user.findFirst({
        where: {
          id: settings.senderUserId,
          companyId: user.companyId,
          status: "ACTIVE",
        },
        select: { id: true },
      });
      if (!sender) {
        return NextResponse.json(
          { error: "Select an active employee as the automated follow-up sender" },
          { status: 400 }
        );
      }
    }
    const current = await prisma.company.findUnique({ where: { id: user.companyId }, select: { name: true, pipelineFollowUpSettings: true, pipelineFollowUpsEnabled: true, pipelineFollowUpsEnabledAt: true } });
    if (!current) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    const previous = normalizePipelineFollowUpSettings(current.pipelineFollowUpSettings);
    for (const stage of ["lead", "qualified"] as const) {
      for (const [index, step] of settings[stage].entries()) {
        const old = previous[stage][index];
        if (old.sms === step.sms && (current.pipelineFollowUpsEnabled || !enabled)) {
          step.smsBudgetVersion = old.smsBudgetVersion;
          continue;
        }
        if (overBudget(current.name, step.sms)) {
          return NextResponse.json({ error: stage + " step " + (index + 1) + " - " + limitMessage }, { status: 400 });
        }
        step.smsBudgetVersion = 1;
      }
    }
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      if (!current.pipelineFollowUpsEnabled && enabled && !current.pipelineFollowUpsEnabledAt) {
        // Anything already in the CRM is intentionally paused when automation is first enabled.
        await tx.customer.updateMany({
          where: { companyId: user.companyId, createdAt: { lt: now }, pipelineFollowUpsPausedAt: null },
          data: { pipelineFollowUpsPausedAt: now, pipelineFollowUpsPausedById: user.id },
        });
      }
      await tx.company.update({
        where: { id: user.companyId },
        data: {
          pipelineFollowUpsEnabled: enabled,
          pipelineFollowUpsEnabledAt: enabled && !current.pipelineFollowUpsEnabledAt ? now : undefined,
          pipelineFollowUpSettings: settings as unknown as Prisma.InputJsonValue,
        },
      });
    });
    return NextResponse.json({ ok: true, enabled, settings });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Pipeline follow-up settings update failed", error);
    return NextResponse.json({ error: "Could not save pipeline settings" }, { status: 500 });
  }
}
