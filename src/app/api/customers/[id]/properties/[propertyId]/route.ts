import { editLocation, LocationConflict, lockLocations } from "@/lib/customers/service-address-write";
import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  forbiddenForFieldRole,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { serializeProperty } from "@/lib/customers/queries";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string; propertyId: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id, propertyId } = await params;
    const existing = await prisma.customerProperty.findFirst({
      where: { id: propertyId, customerId: id, companyId: user.companyId },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await request.json();
    const name = body.name === undefined ? undefined : String(body.name).trim();
    if (name !== undefined && !name) return badRequestResponse("name is required");
    const property = await prisma.$transaction(tx => editLocation(tx,
      { companyId: user.companyId, customerId: id }, propertyId,
      {
        ...(name !== undefined ? { name } : {}),
        ...(body.address !== undefined ? { address: body.address ?? null } : {}),
        ...(body.city !== undefined ? { city: body.city ?? null } : {}),
        ...(body.state !== undefined ? { state: body.state ?? null } : {}),
        ...(body.zip !== undefined ? { zip: body.zip ?? null } : {}),
        ...(body.latitude != null ? { latitude: Number(body.latitude) } : {}),
        ...(body.longitude != null ? { longitude: Number(body.longitude) } : {}),
        ...(body.isPrimary !== undefined ? { isPrimary: Boolean(body.isPrimary) } : {}),
      }, body.expectedAddress, body.expectedPrimary,
    ));

    return NextResponse.json(serializeProperty(property));
  } catch (error) {
    if (error instanceof LocationConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    return unauthorizedResponse();
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const fieldDenied = forbiddenForFieldRole(user.role); if (fieldDenied) return fieldDenied;

    const { id, propertyId } = await params;
    const existing = await prisma.customerProperty.findFirst({
      where: { id: propertyId, customerId: id, companyId: user.companyId },
      select: { id: true, isPrimary: true },
    });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    await prisma.$transaction(async (tx) => {
      const scope = { companyId: user.companyId, customerId: id };
      const locations = await lockLocations(tx, scope);
      if (locations.primary?.id === propertyId || locations.sites.find(p => p.id === propertyId)?.isPrimary) {
        throw new LocationConflict("Choose another primary service address before deleting this property.");
      }
      await tx.customerProperty.delete({ where: { ...scope, id: propertyId } });
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof LocationConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    return unauthorizedResponse();
  }
}
