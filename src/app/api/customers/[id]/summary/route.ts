import { canAccessFieldCustomerComms } from "@/lib/field/access";
import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { getCustomerSummary } from "@/lib/customers/summary";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    if (!(await canAccessFieldCustomerComms(user, id))) {
      return NextResponse.json({ error: "Customer not found" }, { status: 404 });
    }
    const summary = await getCustomerSummary(user.companyId, id);
    if (!summary) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json(summary);
  } catch {
    return unauthorizedResponse();
  }
}
