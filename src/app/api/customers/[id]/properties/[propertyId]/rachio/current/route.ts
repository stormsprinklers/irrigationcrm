import { canAccessFieldCustomerComms } from "@/lib/field/access";
import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { fetchRachioCurrentSchedule } from "@/lib/rachio/property";
import { RachioApiError } from "@/lib/rachio/types";

type Params = { params: Promise<{ id: string; propertyId: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id: customerId, propertyId } = await params;
    if (!(await canAccessFieldCustomerComms(user, customerId))) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }
    const current = await fetchRachioCurrentSchedule(user.companyId, customerId, propertyId);
    return NextResponse.json({ current });
  } catch (error) {
    if (error instanceof RachioApiError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return unauthorizedResponse();
  }
}
