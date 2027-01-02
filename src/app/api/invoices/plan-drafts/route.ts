import { NextResponse } from "next/server";
import { requireSessionUser, badRequestResponse, forbiddenResponse } from "@/lib/api-auth";
import { requestError } from "@/lib/request-error";
import { ensureLatePlanBillingInvoices, pendingPlanDrafts } from "@/lib/maintenance-plans/late-invoices";

export async function GET() {
  try {
    const user = await requireSessionUser();
    if (user.role !== "ADMIN") return forbiddenResponse();
    const periods = await pendingPlanDrafts(user.companyId);
    return NextResponse.json({ drafts: periods.map(p => ({
      id: p.id, customerId: p.enrollment.customerId, name: p.enrollment.customer.name,
      plan: p.enrollment.template.name, dueDate: p.dueDate.toISOString(),
      cents: p.amount.times(100).toNumber(),
    })) });
  } catch (error) { return requestError(error); }
}

export async function POST(request: Request) {
  try {
    const user = await requireSessionUser();
    if (user.role !== "ADMIN") return forbiddenResponse();
    const input = await request.json();
    if (typeof input?.id !== "string" || !input.id || typeof input.customerId !== "string" ||
        typeof input.dueDate !== "string" || !Number.isSafeInteger(input.cents) || input.cents <= 0) {
      return badRequestResponse("Invalid billing period");
    }
    const result = await ensureLatePlanBillingInvoices(user.companyId, input);
    if (!result.created) return NextResponse.json({ error: "The period changed or already has an invoice." }, { status: 409 });
    return NextResponse.json(result, {status: 201});
  } catch (error) { return requestError(error); }
}
