import { listPage } from "@/lib/list-page";
import { NextRequest, NextResponse } from "next/server";
import { VisitStatus } from "@prisma/client";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { listVisitsForCompany } from "@/lib/visits/queries";
import { isFieldRole } from "@/lib/employees";
import { fieldScheduleWhere } from "@/lib/field/access";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = request.nextUrl;
    const pagination = listPage(searchParams, [...Object.values(VisitStatus)]);
    if (!pagination) return NextResponse.json({ error: "Invalid page, status or search" }, { status: 400 });
    const search = searchParams.get("search") ?? undefined;
    const statusParam = searchParams.get("status");
    const status =
      statusParam && Object.values(VisitStatus).includes(statusParam as VisitStatus)
        ? (statusParam as VisitStatus)
        : undefined;

    const { rows: visits, total } = await listVisitsForCompany(user.companyId, { ...pagination,
      search,
      status,
      extraWhere: isFieldRole(user.role)
        ? await fieldScheduleWhere(user)
        : undefined,
    });
    return NextResponse.json({ visits, total });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") return unauthorizedResponse();
    return NextResponse.json({ error: "Could not load records" }, { status: 500 });
  }
}
