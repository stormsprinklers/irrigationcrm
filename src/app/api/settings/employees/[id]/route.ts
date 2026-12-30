import { NextRequest, NextResponse } from "next/server";
import { PayType, UserRole } from "@prisma/client";
import { badRequestResponse, forbiddenResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { canDeleteEmployee, canEditEmployeeColor, canManageEmployeeAccounts, employeeSelectFields, parseEmployeeNameFields, redactEmployeeForRole, resolveEmployeeDivision } from "@/lib/employees";
import {
  generateReviewNameAliases,
  reservedReviewNameTokens,
  REVIEW_ALIAS_ROLES,
  sanitizeReviewAliases,
} from "@/lib/google-business/review-aliases";
import { pushEmployeeToLms } from "@/lib/integrations/lms-sync";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;

    const employee = await prisma.user.findFirst({
      where: { id, companyId: user.companyId },
      select: employeeSelectFields(),
    });
    if (!employee) return NextResponse.json({ error: "Not found" }, { status: 404 });

    return NextResponse.json(redactEmployeeForRole(employee, user.role));
  } catch {
    return unauthorizedResponse();
  }
}

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    const { id } = await params;
    const existing = await prisma.user.findFirst({ where: { id, companyId: user.companyId } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const body = await request.json();

    if (user.role === "CSR") {
      if (!canEditEmployeeColor(user.role)) return forbiddenResponse();
      const keys = Object.keys(body).filter((key) => body[key] !== undefined);
      if (keys.length !== 1 || keys[0] !== "color") {
        return forbiddenResponse("CSRs may only update employee colors");
      }
      await prisma.user.update({
        where: { id },
        data: { color: body.color ?? null },
      });
      const employee = await prisma.user.findUnique({
        where: { id },
        select: employeeSelectFields(),
      });
      return NextResponse.json(employee ? redactEmployeeForRole(employee, user.role) : employee);
    }

    if (!canManageEmployeeAccounts(user.role)) return forbiddenResponse();
    const { serviceAreaIds, ...fields } = body;

    if (fields.email && fields.email !== existing.email) {
      const dup = await prisma.user.findFirst({
        where: {
          companyId: user.companyId,
          email: String(fields.email).toLowerCase(),
          NOT: { id },
        },
      });
      if (dup) return badRequestResponse("Email already in use at this company");
    }

    const nextRole = fields.role !== undefined ? (fields.role as UserRole) : existing.role;
    const resolvedDivision =
      fields.role !== undefined || fields.division !== undefined
        ? resolveEmployeeDivision(
            nextRole,
            fields.division !== undefined ? fields.division ?? null : existing.division
          )
        : undefined;

    const nameFields =
      fields.firstName !== undefined || fields.lastName !== undefined || fields.name !== undefined
        ? parseEmployeeNameFields({
            firstName: fields.firstName ?? existing.firstName,
            lastName: fields.lastName ?? existing.lastName,
            name: fields.name,
          })
        : null;
    if (nameFields && "error" in nameFields) return badRequestResponse(nameFields.error);

    let nextAliases: string[] | undefined;
    const nextFirstName = nameFields?.firstName ?? existing.firstName;
    const nameChanged = Boolean(nameFields && nameFields.firstName !== existing.firstName);
    const isFieldRole = REVIEW_ALIAS_ROLES.includes(nextRole);

    if (fields.reviewNameAliases !== undefined) {
      const reserved = await reservedReviewNameTokens(user.companyId, id);
      const sanitized = sanitizeReviewAliases(fields.reviewNameAliases, reserved, nextFirstName);
      if (sanitized.collisions.length) {
        return badRequestResponse(
          `These aliases overlap another technician: ${sanitized.collisions.join(", ")}`
        );
      }
      nextAliases = sanitized.aliases;
    } else if (isFieldRole && (nameChanged || existing.reviewNameAliases.length === 0)) {
      nextAliases = await generateReviewNameAliases({
        companyId: user.companyId,
        userId: id,
        firstName: nextFirstName,
      });
    } else if (!isFieldRole) {
      nextAliases = [];
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          ...(nameFields ? {
            firstName: nameFields.firstName,
            lastName: nameFields.lastName,
            name: nameFields.name,
          } : {}),
          ...(fields.email !== undefined ? { email: String(fields.email).toLowerCase() } : {}),
          ...(fields.phone !== undefined ? { phone: fields.phone ?? null } : {}),
          ...(fields.role !== undefined ? { role: fields.role as UserRole } : {}),
          ...(fields.title !== undefined ? { title: fields.title ?? null } : {}),
          ...(resolvedDivision !== undefined ? { division: resolvedDivision } : {}),
          ...(fields.color !== undefined ? { color: fields.color ?? null } : {}),
          ...(fields.photoUrl !== undefined ? { photoUrl: fields.photoUrl ?? null } : {}),
          ...(fields.websiteTeamSlug !== undefined
            ? { websiteTeamSlug: fields.websiteTeamSlug ?? null }
            : {}),
          ...(fields.address !== undefined ? { address: fields.address ?? null } : {}),
          ...(fields.city !== undefined ? { city: fields.city ?? null } : {}),
          ...(fields.state !== undefined ? { state: fields.state ?? null } : {}),
          ...(fields.zip !== undefined ? { zip: fields.zip ?? null } : {}),
          ...(fields.birthDate !== undefined
            ? { birthDate: fields.birthDate ? new Date(fields.birthDate) : null }
            : {}),
          ...(fields.tags !== undefined ? { tags: Array.isArray(fields.tags) ? fields.tags : [] } : {}),
          ...(nextAliases !== undefined ? { reviewNameAliases: nextAliases } : {}),
          ...(fields.payType !== undefined
            ? { payType: fields.payType ? (fields.payType as PayType) : null }
            : {}),
          ...(fields.hourlyRate !== undefined
            ? { hourlyRate: fields.hourlyRate != null ? Number(fields.hourlyRate) : null }
            : {}),
          ...(fields.commissionPercent !== undefined
            ? {
                commissionPercent:
                  fields.commissionPercent != null ? Number(fields.commissionPercent) : null,
              }
            : {}),
          ...(fields.annualSalary !== undefined
            ? { annualSalary: fields.annualSalary != null ? Number(fields.annualSalary) : null }
            : {}),
          ...(fields.onlineBookingEnabled !== undefined
            ? { onlineBookingEnabled: Boolean(fields.onlineBookingEnabled) }
            : {}),
        },
      });

      if (Array.isArray(serviceAreaIds)) {
        await tx.userServiceArea.deleteMany({ where: { userId: id } });
        if (serviceAreaIds.length) {
          await tx.userServiceArea.createMany({
            data: serviceAreaIds.map((serviceAreaId: string) => ({ userId: id, serviceAreaId })),
          });
        }
      }

      if (existing.role === UserRole.AFFILIATE && nextRole !== UserRole.AFFILIATE) {
        await tx.integrationCredential.updateMany({
          where: { ownerUserId: id, type: "AFFILIATE", enabled: true },
          data: { enabled: false },
        });
      }
    });

    const employee = await prisma.user.findUnique({
      where: { id },
      select: employeeSelectFields(),
    });

    const lmsSync = employee && employee.role !== UserRole.AFFILIATE
      ? await pushEmployeeToLms(employee)
      : null;

    return NextResponse.json({
      ...employee,
      lmsSyncStatus: lmsSync ? (lmsSync.ok ? "synced" : "error") : employee?.lmsSyncStatus,
      lmsSyncError: lmsSync && !lmsSync.ok ? lmsSync.error : undefined,
    });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json({ error: "Failed to update employee" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!canDeleteEmployee(user.role)) return forbiddenResponse();

    const { id } = await params;
    if (id === user.id) return badRequestResponse("Cannot delete your own account");

    const existing = await prisma.user.findFirst({ where: { id, companyId: user.companyId } });
    if (!existing) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const futureJobs = await prisma.visit.count({
      where: {
        assignedUserId: id,
        startAt: { gt: new Date() },
        status: { not: "CANCELLED" },
      },
    });
    if (futureJobs > 0) {
      return badRequestResponse("Employee has future scheduled visits. Archive instead.");
    }

    await prisma.user.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    return NextResponse.json({ error: "Failed to delete employee" }, { status: 500 });
  }
}
