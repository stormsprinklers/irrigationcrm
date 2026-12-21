import { NextRequest, NextResponse } from "next/server";
import { ApplicantStage } from "@prisma/client";
import {
  badRequestResponse,
  forbiddenResponse,
  notFoundResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { serializeApplicant, rescoreApplicant, updateApplicantStage } from "@/lib/hiring/applicants";
import { assigned, hiringScope } from "@/lib/hiring/access";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const scope=await hiringScope(user);
    if (!scope) return forbiddenResponse();
    const { id } = await params;

    const applicant = await prisma.jobApplicant.findFirst({
      where: { id, ...scope },
      include: {
        bookings: {
          where: { status: { not: "CANCELLED" } },
          orderBy: { startAt: "asc" },
          include: { manager: { select: { id: true, name: true } } },
        },
      },
    });
    if (!applicant) return notFoundResponse();

    const allowed=!user.trueRole && await assigned(user,applicant.jobSlug);
    const hasPhoto=allowed && (await prisma.$queryRaw<{present:boolean}[]>`SELECT EXISTS(SELECT 1 FROM hiring_documents WHERE applicant_id=${id} AND expires_at>now()) AS present`)[0].present;
    return NextResponse.json({...serializeApplicant(applicant),hasPhoto,canOnboard:allowed&&user.role!=="CSR",admin:user.role==="ADMIN"});
  } catch {
    return unauthorizedResponse();
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const scope=await hiringScope(user);
    if (!scope) return forbiddenResponse();
    const { id } = await params;
    if (!await prisma.jobApplicant.findFirst({where:{id,...scope},select:{id:true}})) return notFoundResponse();
    const body = await request.json();

    if (body.rescore === true) {
      const updated = await rescoreApplicant(user.companyId, id);
      if (!updated) return notFoundResponse();
      return NextResponse.json(serializeApplicant(updated));
    }

    if (
      body.stage === undefined ||
      !Object.values(ApplicantStage).includes(body.stage as ApplicantStage)
    ) {
      return badRequestResponse("Invalid stage");
    }

    const updated = await updateApplicantStage(
      user.companyId,
      id,
      body.stage as ApplicantStage
    );
    if (!updated) return notFoundResponse();
    return NextResponse.json(serializeApplicant(updated));
  } catch {
    return unauthorizedResponse();
  }
}
