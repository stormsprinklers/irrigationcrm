import { listPage } from "@/lib/list-page";
import { InvoiceStatus } from "@prisma/client";
import { requestError } from "@/lib/request-error";
import { NextRequest, NextResponse } from "next/server";
import {
  forbiddenResponse,
  requireSessionUser,
} from "@/lib/api-auth";
import { canAccessInvoices } from "@/lib/invoices/permissions";
import { listInvoices } from "@/lib/invoices/queries";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!canAccessInvoices(user.role)) return forbiddenResponse();

    const { searchParams } = request.nextUrl;
    const pagination = listPage(searchParams, [...Object.values(InvoiceStatus), "open"]);
    if (!pagination) return NextResponse.json({ error: "Invalid page, status or search" }, { status: 400 });

    const { rows: invoices, total } = await listInvoices(user.companyId, { ...pagination,
      customerId: searchParams.get("customerId") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      search: searchParams.get("search") ?? undefined,
    });

    return NextResponse.json({ invoices, total });
  } catch (error) {
    return requestError(error);
  }
}
