import { listPage } from "@/lib/list-page";
import { createOnce } from "@/lib/create-request";
import { validFields } from "@/lib/request-error";
import { requestError } from "@/lib/request-error";
import { NextRequest, NextResponse } from "next/server";
import { LeadStatus } from "@prisma/client";
import { badRequestResponse, requireSessionUser, } from "@/lib/api-auth";
import { ensureLeadHasContact, listLeads, serializeLead } from "@/lib/leads/queries";
import { leadInclude } from "@/lib/leads/queries";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = request.nextUrl;
    const pagination = listPage(searchParams, [...Object.values(LeadStatus)]);
    if (!pagination) return NextResponse.json({ error: "Invalid page, status or search" }, { status: 400 });
    const search = searchParams.get("search") ?? undefined;
    const statusParam = searchParams.get("status");
    const status =
      statusParam && Object.values(LeadStatus).includes(statusParam as LeadStatus)
        ? (statusParam as LeadStatus)
        : undefined;
    const category = searchParams.get("category") === "giving" ? "GIVING" as const : "STANDARD" as const;

    const { rows: leads, total } = await listLeads(user.companyId, { ...pagination, search, status, category });
    return NextResponse.json({ leads, total });
  } catch (error) {
    return requestError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const body = await request.json();
    if (!validFields(body, ["name", "phone", "email", "source"], 320) ||
        !validFields(body, ["assignedUserId", "status"]) || !validFields(body, ["notes"], 20000) ||
        !body.name?.trim()) return badRequestResponse("name is required");

    if (body.status != null && !Object.values(LeadStatus).includes(body.status)) {
      return badRequestResponse("Invalid lead status");
    }
    if (body.assignedUserId != null && !await prisma.user.findFirst({
      where: { id: body.assignedUserId, companyId: user.companyId }, select: { id: true },
    })) return badRequestResponse("Invalid assignee");
    const created = await createOnce(user, "lead", request.headers.get("Idempotency-Key"), body, async tx => {
      const lead = await tx.lead.create({
        data: {
          companyId: user.companyId,
          name: body.name.trim(),
          phone: body.phone ?? null,
          email: body.email ?? null,
          source: body.source ?? null,
          status: (body.status as LeadStatus) ?? LeadStatus.NEW,
          assignedUserId: body.assignedUserId ?? null,
          notes: body.notes ?? null,
        },
        select: { id: true },
      });
      return lead.id;
    });

    const existing = await prisma.lead.findFirst({
      where: { id: created.id, companyId: user.companyId }, select: { convertedCustomerId: true },
    });
    if (!existing) return NextResponse.json({ error: "Lead no longer available" }, { status: 409 });
    if (!existing.convertedCustomerId) await ensureLeadHasContact(user.companyId, created.id);
    const lead = await prisma.lead.findUniqueOrThrow({
      where: { id: created.id, companyId: user.companyId },
      include: leadInclude,
    });

    return NextResponse.json(serializeLead(lead), { status: 201 });
  } catch (error) {
    return requestError(error);
  }
}
