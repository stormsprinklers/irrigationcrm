import {validOption} from "@/lib/maintenance-plans/options";
import { NextRequest, NextResponse } from "next/server";
import type {
  BillingFrequency,
  CancellationFeeType,
  PlanDurationType,
  PlanVisitSeason,
  UserRole,
} from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { requireCompanyMaintenancePlans } from "@/lib/maintenance-plans/feature";
import { getTemplate, listTemplates } from "@/lib/maintenance-plans/queries";
import { canManageTemplates, canReadCustomerPlans } from "@/lib/maintenance-plans/permissions";
import { prisma } from "@/lib/prisma";

type VisitTemplateInput = {
  name: string;
  season?: PlanVisitSeason;
  defaultMonth: number;
  visitTitle: string;
  description?: string | null;
  estimatedMinutes?: number;
  sortOrder?: number;
};

export async function GET() {
  try {
    const user = await requireSessionUser();
    if (!canReadCustomerPlans(user.role)) return forbiddenResponse();
    await requireCompanyMaintenancePlans(user.companyId);

    const templates = await listTemplates(user.companyId);
    if (user.role === "TECH") {
      const active = templates.filter(t => t.active).map(({ id, name, description, basePrice, includedZones,
        extraZonePrice, durationYears, active, allowedBillingFrequencies, autoRenewDefault, benefits, addons }) =>
        ({ id, name, description, basePrice, includedZones, extraZonePrice, durationYears, active,
          allowedBillingFrequencies, autoRenewDefault, benefits, addons: addons.filter(a => a.active) }));
      return NextResponse.json({ templates: active, total: active.length }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const sales=canManageTemplates(user.role as UserRole)?await prisma.maintenancePlanEnrollment.findMany({
      where:{companyId:user.companyId,status:"ACTIVE",soldById:{not:null}},
      select:{id:true,soldById:true,acceptedAt:true,template:{select:{saleCommission:true,name:true}}}
    }):[];
    const staff=await prisma.user.findMany({where:{companyId:user.companyId,id:{in:sales.map(s=>s.soldById!)}},select:{id:true,name:true}});
    if(!canManageTemplates(user.role as UserRole))for(const option of templates)option.saleCommission=0;
    return NextResponse.json({templates,total:templates.length,sales:sales.map(s=>({
      id:s.id,staff:staff.find(u=>u.id===s.soldById)?.name??"Former employee",plan:s.template.name,commission:Number(s.template.saleCommission),date:s.acceptedAt
    }))});
  } catch (error) {
    if (error instanceof Error && error.message.includes("disabled")) {
      return forbiddenResponse(error.message);
    }
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canManageTemplates(user.role as UserRole)) return forbiddenResponse();
    await requireCompanyMaintenancePlans(user.companyId);

    const body = await request.json();
    if(!validOption(body)) return NextResponse.json({error:"Invalid price, zones or commission"},{status:400});

    if (!body.name) return badRequestResponse("name is required");
    if (body.basePrice === undefined) return badRequestResponse("basePrice is required");

    const visitTemplates = Array.isArray(body.visitTemplates) ? (body.visitTemplates as VisitTemplateInput[]) : [];

    const template = await prisma.maintenancePlanTemplate.create({
      data: {
        companyId: user.companyId,
        name: String(body.name),
        description: body.description ?? null,
        termsText: body.termsText ?? null,
        termsHtml: body.termsHtml ?? null,
        includedZones:body.includedZones,extraZonePrice:body.extraZonePrice,saleCommission:body.saleCommission,
        basePrice: Number(body.basePrice),
        active: body.active !== undefined ? Boolean(body.active) : true,
        durationType: (body.durationType as PlanDurationType) ?? "FIXED_TERM",
        durationYears: body.durationYears ?? null,
        allowedBillingFrequencies: (body.allowedBillingFrequencies as BillingFrequency[]) ?? ["ANNUAL"],
        autoRenewDefault: body.autoRenewDefault !== undefined ? Boolean(body.autoRenewDefault) : true,
        cancellationFeeType: (body.cancellationFeeType as CancellationFeeType) ?? "NONE",
        cancellationFeeAmount: body.cancellationFeeAmount ?? null,
        cancellationNoticeDays: body.cancellationNoticeDays ?? 0,
        benefits: Array.isArray(body.benefits) ? body.benefits : [],
        visitTemplates: visitTemplates.length
          ? {
              create: visitTemplates.map((vt, index) => ({
                name: String(vt.name),
                season: vt.season ?? "CUSTOM",
                defaultMonth: Number(vt.defaultMonth),
                visitTitle: String(vt.visitTitle),
                description: vt.description ?? null,
                estimatedMinutes: vt.estimatedMinutes ?? 60,
                sortOrder: vt.sortOrder ?? index,
              })),
            }
          : undefined,
      },
    });



    const full = await getTemplate(user.companyId, template.id);
    return NextResponse.json(full, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message.includes("disabled")) {
      return forbiddenResponse(error.message);
    }
    return unauthorizedResponse();
  }
}
