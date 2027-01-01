import { primaryData, serviceStreet } from "@/lib/customers/service-address";
import { NextRequest, NextResponse } from "next/server";
import { forbiddenForFieldRole, badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { countCustomers, getCustomerForCompany, listCustomers, serializeCustomer } from "@/lib/customers/queries";
import { parseCustomerRecordSegment } from "@/lib/customers/lifetime-value";
import { findCustomerByContact } from "@/lib/inbox/customer-lookup";
import { normalizePhone } from "@/lib/inbox/phone";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = request.nextUrl;
    const filters = {
      search: searchParams.get("search") ?? undefined,
      city: searchParams.get("city") ?? undefined,
      zip: searchParams.get("zip") ?? undefined,
      leadSource: searchParams.get("leadSource") ?? undefined,
      company: searchParams.get("company") ?? undefined,
      doNotService: searchParams.get("doNotService") === "true" ? "true" as const : searchParams.get("doNotService") === "false" ? "false" as const : undefined,
      status: (searchParams.get("status") as "ACTIVE" | "ARCHIVED" | "ALL" | null) ?? undefined,
      segment: parseCustomerRecordSegment(searchParams.get("segment")),
    };
    const page = Math.max(1, Math.min(100_000, Math.floor(Number(searchParams.get("page")) || 1)));
    const pageSize = Math.max(10, Math.min(100, Math.floor(Number(searchParams.get("pageSize")) || 25)));
    const requestedSort = searchParams.get("sortBy");
    const sortBy = requestedSort === "phone" || requestedSort === "email" ? requestedSort : "name";
    const [customers, total] = await Promise.all([
      listCustomers(user.companyId, filters, { skip: (page - 1) * pageSize, take: pageSize, sortBy, sortDesc: searchParams.get("sortDesc") === "true" }),
      countCustomers(user.companyId, filters),
    ]);
    return NextResponse.json({ customers, total, page, pageSize });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    console.error("Customer list failed", error);
    return NextResponse.json({ error: "Failed to load customers" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const body = await request.json();
    if (!body.name?.trim()) return badRequestResponse("name is required");

    const phone = body.phone ? normalizePhone(String(body.phone)) : null;
    const email = body.email ? String(body.email).trim().toLowerCase() : null;
    const existing = await findCustomerByContact(user.companyId, { phone, email });
    if (existing) {
      const match = await getCustomerForCompany(user.companyId, existing.id);
      return NextResponse.json(
        {
          error: `A matching customer already exists: ${existing.name}`,
          existingCustomerId: existing.id,
          existingCustomerName: existing.name,
          givingContact: match?.givingProgramOnly && match.status === "ACTIVE" && !match.doNotService
            ? serializeCustomer(match)
            : undefined,
        },
        { status: 409 }
      );
    }

    const location = {
      address: body.address ?? null, city: body.city ?? null,
      state: body.state ?? null, zip: body.zip ?? null,
    };
    const customer = await prisma.customer.create({
      data: {
        companyId: user.companyId,
        name: String(body.name).trim(),
        phone,
        email,
        companyName: body.companyName ?? null,
        ...location,
        ...(serviceStreet(location) ? {
          properties: { create: { companyId: user.companyId, ...primaryData(location) } },
        } : {}),
        leadSource: body.leadSource ?? null,
      },
      include: {
        _count: { select: { properties: true, visits: true, estimates: true, invoices: true } },
      },
    });

    void import("@/lib/referrals/members")
      .then(({ autoEnrollCustomerIfEnabled }) => autoEnrollCustomerIfEnabled(user.companyId, customer.id))
      .catch(() => console.error("Customer referral enrollment failed", customer.id));

    return NextResponse.json(serializeCustomer(customer), { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    console.error("Customer creation failed", error instanceof Error ? error.name : "Unknown error",
      error && typeof error === "object" && "code" in error ? error.code : undefined);
    return NextResponse.json({ error: "Could not confirm the save. Search for the customer before retrying." }, { status: 500 });
  }
}
