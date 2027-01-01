import { addressFields, addressOf } from "@/lib/customers/service-address";
import { LocationConflict, syncProfileAddress } from "@/lib/customers/service-address-write";
import { writeStaffAuditLog } from "@/lib/audit/staff-audit";
import { NextRequest, NextResponse } from "next/server";
import {
  forbiddenForFieldRole,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import {
  canApproveCustomerDeletion,
  canDeleteCustomers,
  canEditCustomerTags,
  canFlagDoNotService,
  canManageCustomers,
} from "@/lib/customers/permissions";
import { deleteCustomerForCompany } from "@/lib/customers/delete";
import { getCustomerForCompany, serializeCustomer } from "@/lib/customers/queries";
import { customerIsContact } from "@/lib/customers/lifetime-value";
import { normalizePhone } from "@/lib/inbox/phone";
import { prisma } from "@/lib/prisma";
import { CampaignChannel } from "@prisma/client";
import { unenrollCustomerFromCampaigns } from "@/lib/marketing/opt-out";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    const customer = await getCustomerForCompany(user.companyId, id);
    if (!customer) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { canAccessFieldCustomerComms } = await import("@/lib/field/access");
    const secondaryEmails = await prisma.customerEmail.findMany({
      where: { companyId: user.companyId, customerId: id },
      select: { email: true },
      orderBy: { createdAt: "asc" },
    });
    return NextResponse.json({
      ...serializeCustomer(customer),
      secondaryEmails: secondaryEmails.map((item) => item.email),
      isContact: await customerIsContact(user.companyId, id),
      canViewCustomerComms: await canAccessFieldCustomerComms(user, id),
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    const existing = await prisma.customer.findFirst({ where: { id, companyId: user.companyId } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await request.json();
    const bodyKeys = Object.keys(body).filter((key) => body[key] !== undefined);

    if (user.role === "TECH" || user.role === "INSTALLER") {
      if (!canEditCustomerTags(user.role)) return forbiddenResponse();
      const allowedKeys = new Set(["tags"]);
      if (bodyKeys.length === 0 || bodyKeys.some((key) => !allowedKeys.has(key))) {
        return forbiddenResponse();
      }
    } else {
      const fieldDenied = forbiddenForFieldRole(user.role);
      if (fieldDenied) return fieldDenied;
    }

    if (body.doNotService !== undefined && !canFlagDoNotService(user.role)) {
      return forbiddenResponse();
    }

    const marketingEmailOptOut =
      body.marketingEmailOptOut === undefined
        ? undefined
        : Boolean(body.marketingEmailOptOut);
    const marketingSmsOptOut =
      body.marketingSmsOptOut === undefined
        ? undefined
        : Boolean(body.marketingSmsOptOut);

    const customer = await prisma.$transaction(async tx => {
      if (addressFields.some(key => body[key] !== undefined)) {
        const next = addressOf(existing);
        for (const key of addressFields) {
          if (body[key] !== undefined) next[key] = body[key] ?? null;
        }
        await syncProfileAddress(tx, { companyId: user.companyId, customerId: id },
          next, body.expectedAddress ?? addressOf(existing));
      }
      return tx.customer.update({
        where: { id, companyId: user.companyId },
        data: {
          ...(body.name !== undefined ? { name: String(body.name) } : {}),
          ...(body.phone !== undefined
            ? { phone: body.phone ? normalizePhone(String(body.phone)) : null }
            : {}),
          ...(body.email !== undefined ? { email: body.email ?? null } : {}),
          ...(body.companyName !== undefined ? { companyName: body.companyName ?? null } : {}),
          ...(body.address !== undefined ? { address: body.address ?? null } : {}),
          ...(body.city !== undefined ? { city: body.city ?? null } : {}),
          ...(body.state !== undefined ? { state: body.state ?? null } : {}),
          ...(body.zip !== undefined ? { zip: body.zip ?? null } : {}),
          ...(body.leadSource !== undefined ? { leadSource: body.leadSource ?? null } : {}),
          ...(body.doNotService !== undefined ? { doNotService: Boolean(body.doNotService) } : {}),
          ...(marketingEmailOptOut !== undefined || body.doNotService === true
            ? { marketingEmailOptOut: body.doNotService === true || marketingEmailOptOut === true }
            : {}),
          ...(marketingSmsOptOut !== undefined || body.doNotService === true
            ? { marketingSmsOptOut: body.doNotService === true || marketingSmsOptOut === true }
            : {}),
          ...(body.appointmentReminderEmailOptOut !== undefined
            || body.doNotService === true
            ? { appointmentReminderEmailOptOut: body.doNotService === true || Boolean(body.appointmentReminderEmailOptOut) }
            : {}),
          ...(body.appointmentReminderSmsOptOut !== undefined
            || body.doNotService === true
            ? { appointmentReminderSmsOptOut: body.doNotService === true || Boolean(body.appointmentReminderSmsOptOut) }
            : {}),
          ...(body.tags !== undefined
            ? {
                tags: Array.isArray(body.tags)
                  ? body.tags.map((t: unknown) => String(t).trim()).filter(Boolean)
                  : [],
              }
            : {}),
          ...(body.status !== undefined && canManageCustomers(user.role)
            ? { status: body.status === "ARCHIVED" ? "ARCHIVED" : "ACTIVE" }
            : {}),
        },
        include: {
          _count: { select: { properties: true, visits: true, estimates: true, invoices: true } },
        },
      });
    });

    const changed = (["name","address","city","state","zip","phone","email","status","doNotService",
      "marketingEmailOptOut","marketingSmsOptOut","tags"] as const)
      .filter(key => JSON.stringify(existing[key]) !== JSON.stringify(customer[key]));
    if (changed.length) {
      const details = (record: typeof existing) => Object.fromEntries(changed.map(key => [key,record[key]]));
      await writeStaffAuditLog({companyId:user.companyId,actorId:user.id,customerId:id,
        entityType:"Customer",entityId:id,action:"update",field:changed.join(", "),
        before:details(existing),after:details(customer)});
    }

    if (body.doNotService === true) {
      await unenrollCustomerFromCampaigns({
        customerId: id,
        companyId: user.companyId,
        reason: "Do not service",
      });
    } else if (marketingEmailOptOut === true) {
      await unenrollCustomerFromCampaigns({
        customerId: id,
        companyId: user.companyId,
        channel: CampaignChannel.EMAIL,
        reason: "Marketing email opt-out",
      });
    }
    if (body.doNotService !== true && marketingSmsOptOut === true) {
      await unenrollCustomerFromCampaigns({
        customerId: id,
        companyId: user.companyId,
        channel: CampaignChannel.SMS,
        reason: "Marketing SMS opt-out",
      });
    }

    return NextResponse.json({
      ...serializeCustomer(customer),
      isContact: await customerIsContact(user.companyId, id),
    });
  } catch (error) {
    if (error instanceof LocationConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    return unauthorizedResponse();
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role);
    if (fieldDenied) return fieldDenied;
    if (!canDeleteCustomers(user.role)) return forbiddenResponse();

    const { id } = await params;
    const result = await deleteCustomerForCompany(user.companyId, id, {
      allowBillingHistory: canApproveCustomerDeletion(user.role),
    });
    if ("notFound" in result && result.notFound) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    if (!result.ok) {
      return NextResponse.json(
        {
          error: "error" in result ? result.error : "Failed to delete customer",
          requiresAdminApproval:
            "requiresAdminApproval" in result && result.requiresAdminApproval,
        },
        { status: 409 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    console.error("[customers] delete failed", error);
    const message = error instanceof Error ? error.message : "Failed to delete customer";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
