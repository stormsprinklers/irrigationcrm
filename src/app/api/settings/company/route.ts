import { requestError } from "@/lib/request-error";
import { NextRequest, NextResponse } from "next/server";
import { forbiddenResponse, requireSessionUser, } from "@/lib/api-auth";
import { sanitizeBrandPalette, type BrandPalette } from "@/lib/brand-palette";
import {
  ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES,
} from "@/lib/company/features";
import { getAppBaseUrl } from "@/lib/app-url";
import { parseCustomerBaseUrlInput, parsePublicHttpUrl } from "@/lib/company/customer-url";
import { companySettingsSelect, serializeCompanySettings } from "@/lib/company/types";
import { clampOnlineBookingSlotMinutes } from "@/lib/booking/slot-minutes";
import { countActiveMaintenanceEnrollments } from "@/lib/maintenance-plans/feature";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
      select: companySettingsSelect,
    });
    if (!company) return NextResponse.json({ error: "Company not found" }, { status: 404 });
    const activeMaintenanceEnrollmentCount = await countActiveMaintenanceEnrollments(
      user.companyId
    );
    return NextResponse.json({
      ...serializeCompanySettings(company),
      appBaseUrl: getAppBaseUrl(),
      activeMaintenanceEnrollmentCount,
    });
  } catch (error) {
    return requestError(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (user.role !== "ADMIN" && user.role !== "MANAGER") {
      return forbiddenResponse();
    }

    const body = await request.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Invalid settings" }, { status: 400 });
    }
    const allowed = { ...companySettingsSelect };
    delete (allowed as { id?: boolean }).id;

    const data: Record<string, unknown> = {};
    for (const key of Object.keys(body)) {
      if (key === "id") continue;
      // From address is managed under Settings → Inbox, not company profile save.
      if (key === "sendgridFrom") continue;
      if (Object.hasOwn(allowed, key)) {
        const value = body[key];
        if ((/^(notify|portalShow|portalAllow)/.test(key) || /Enabled$/.test(key) ||
            ["showStormAiFab", "onlineBookingVirtualOnly", "mergeVisitChecklists", "portalRachioAllowRun"].includes(key))
            && typeof value !== "boolean") {
          return NextResponse.json({ error: "Expected an on/off setting", field: key }, { status: 400 });
        }
        if (["arrivalWindowHours", "onlineBookingSlotMinutes", "monthlyRevenueTarget"].includes(key) &&
            value != null && value !== "" && ((typeof value !== "number" && typeof value !== "string") ||
            !Number.isFinite(Number(value)) || Number(value) < 0)) {
          return NextResponse.json({ error: "Enter a valid number", field: key }, { status: 400 });
        }
        data[key] = value;
      }
    }

    if ("brandPalette" in data || "brandPrimaryColor" in data || "brandSecondaryColor" in data) {
      const fromBody =
        data.brandPalette && typeof data.brandPalette === "object"
          ? (data.brandPalette as Partial<BrandPalette>)
          : {};
      const palette = sanitizeBrandPalette({
        ...fromBody,
        primary: (data.brandPrimaryColor as string | null | undefined) ?? fromBody.primary,
        secondary: (data.brandSecondaryColor as string | null | undefined) ?? fromBody.secondary,
      });
      data.brandPalette = palette;
      data.brandPrimaryColor = palette.primary;
      data.brandSecondaryColor = palette.secondary;
    }

    if (data.maintenancePlansFeaturesEnabled === false) {
      const activeCount = await countActiveMaintenanceEnrollments(user.companyId);
      if (activeCount > 0) {
        return NextResponse.json(
          {
            error: `Cannot disable maintenance plans while ${activeCount} customer${
              activeCount === 1 ? " is" : "s are"
            } actively enrolled (${ACTIVE_MAINTENANCE_ENROLLMENT_STATUSES.join(", ")}).`,
            activeMaintenanceEnrollmentCount: activeCount,
          },
          { status: 400 }
        );
      }
    }

    if ("monthlyRevenueTarget" in data) {
      const raw = data.monthlyRevenueTarget;
      if (raw === null || raw === "" || raw === undefined) {
        data.monthlyRevenueTarget = null;
      } else {
        const n = typeof raw === "number" ? raw : Number(raw);
        data.monthlyRevenueTarget = Number.isFinite(n) ? n : null;
      }
    }

    if ("showStormAiFab" in data) {
      data.showStormAiFab = Boolean(data.showStormAiFab);
    }

    for (const key of [
      "winterizationTabStartMonth",
      "winterizationTabStartDay",
      "winterizationTabEndMonth",
      "winterizationTabEndDay",
    ] as const) {
      if (key in data) {
        const n = Number(data[key]);
        data[key] = Number.isFinite(n) ? Math.trunc(n) : undefined;
        if (data[key] === undefined) delete data[key];
      }
    }

    if ("customerBaseUrl" in data) {
      try {
        data.customerBaseUrl = parseCustomerBaseUrlInput(data.customerBaseUrl);
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Invalid customer domain" },
          { status: 400 }
        );
      }
    }

    for (const key of ["websiteBookingUrl", "websiteWinterizationBookingUrl"] as const) {
      if (key in data) {
        try {
          data[key] = parsePublicHttpUrl(
            data[key],
            key === "websiteBookingUrl" ? "website booking URL" : "winterization booking URL"
          );
        } catch (err) {
          return NextResponse.json(
            { error: err instanceof Error ? err.message : "Invalid booking URL" },
            { status: 400 }
          );
        }
      }
    }

    if ("onlineBookingSlotMinutes" in data) {
      data.onlineBookingSlotMinutes = clampOnlineBookingSlotMinutes(data.onlineBookingSlotMinutes);
    }

    if ("arrivalWindowHours" in data) {
      const hours = Number(data.arrivalWindowHours);
      data.arrivalWindowHours = Number.isFinite(hours)
        ? Math.min(12, Math.max(1, Math.round(hours)))
        : 3;
    }

    const company = await prisma.$transaction(async tx => {
      if (body._expected !== undefined) {
        if (body._company !== user.companyId || !body._expected || typeof body._expected !== "object") return null;
        await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${user.companyId} FOR UPDATE`;
        const current = await tx.company.findUniqueOrThrow({
          where: { id: user.companyId }, select: companySettingsSelect,
        });
        const snapshot = serializeCompanySettings(current);
        for (const key of Object.keys(data)) {
          if (!Object.hasOwn(body._expected, key) ||
              JSON.stringify(body._expected[key]) !== JSON.stringify(Reflect.get(snapshot, key))) return null;
        }
      }
      return tx.company.update({
        where: { id: user.companyId }, data, select: companySettingsSelect,
      });
    });
    if (!company) return NextResponse.json({
      error: "These settings changed elsewhere. Copy your edits, then reload before saving.",
    }, { status: 409 });

    const activeMaintenanceEnrollmentCount = await countActiveMaintenanceEnrollments(
      user.companyId
    );

    return NextResponse.json({
      ...serializeCompanySettings(company),
      appBaseUrl: getAppBaseUrl(),
      activeMaintenanceEnrollmentCount,
    });
  } catch (error) {
    return requestError(error);
  }
}
