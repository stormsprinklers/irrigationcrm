import { addLocation, LocationConflict } from "@/lib/customers/service-address-write";
import { NextRequest, NextResponse } from "next/server";
import { forbiddenForFieldRole, badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { listCustomerProperties, serializeProperty } from "@/lib/customers/queries";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

async function assertCustomer(companyId: string, customerId: string) {
  return prisma.customer.findFirst({ where: { id: customerId, companyId } });
}

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    if (!(await assertCustomer(user.companyId, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const properties = await listCustomerProperties(user.companyId, id);
    return NextResponse.json(properties.map(serializeProperty));
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id } = await params;
    if (!(await assertCustomer(user.companyId, id))) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const body = await request.json();
    if (!body.name?.trim()) return badRequestResponse("name is required");

    const property = await prisma.$transaction(tx => addLocation(tx,
      { companyId: user.companyId, customerId: id },
      {
        name: String(body.name).trim(),
        address: body.address ?? null,
        city: body.city ?? null,
        state: body.state ?? null,
        zip: body.zip ?? null,
        ...(body.latitude != null ? { latitude: Number(body.latitude) } : {}),
        ...(body.longitude != null ? { longitude: Number(body.longitude) } : {}),
        isPrimary: Boolean(body.isPrimary),
      },
      body.ensurePrimary === true,
    ));

    return NextResponse.json(serializeProperty(property), { status: 201 });
  } catch (error) {
    if (error instanceof LocationConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    return unauthorizedResponse();
  }
}
