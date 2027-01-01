import { fieldHistoryWindow } from "@/lib/field/access";
import { NextResponse } from "next/server";
import {
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";
import { listCustomerCallHistory } from "@/lib/voice/call-history-queries";
import { backfillCallLogCustomers } from "@/lib/voice/backfill-call-customers";
import { backfillCallLogEmployees } from "@/lib/voice/backfill-call-employees";
import {
  canAccessFieldCustomerComms,
  FIELD_CUSTOMER_COMMS_FORBIDDEN,
} from "@/lib/field/access";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id: customerId } = await params;

    const customer = await prisma.customer.findFirst({
      where: { id: customerId, companyId: user.companyId },
      select: { id: true },
    });
    if (!customer) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    if (!(await canAccessFieldCustomerComms(user, customerId))) {
      return forbiddenResponse(FIELD_CUSTOMER_COMMS_FORBIDDEN);
    }

    // Opening an SMS thread should not trigger a company-wide backfill.
    if (new URL(request.url).searchParams.get("linkedOnly") !== "true") {
      await backfillCallLogCustomers({ companyId: user.companyId, take: 500 }).catch(() => {});
      await backfillCallLogEmployees({ companyId: user.companyId, take: 500 }).catch(() => {});
    }

    const calls = await listCustomerCallHistory(user.companyId, customerId, 50, fieldHistoryWindow(user));
    return NextResponse.json({ calls });
  } catch {
    return unauthorizedResponse();
  }
}
