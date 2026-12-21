import { NextRequest, NextResponse } from "next/server";
import {
  badRequestResponse,
  forbiddenResponse,
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { getHiringManagerSlots } from "@/lib/hiring/availability";
import { hiringScope } from "@/lib/hiring/access";
import { DEFAULT_BUSINESS_HOURS } from "@/lib/company/types";
import { prisma } from "@/lib/prisma";

export async function GET(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const scope=await hiringScope(user);
    if (!scope) return forbiddenResponse();

    const userId = request.nextUrl.searchParams.get("userId") ?? user.id;
    if (user.role!=="ADMIN" && user.id!==userId) return forbiddenResponse();
    const manager = await prisma.user.findFirst({
      where: {
        id: userId,
        companyId: user.companyId,
        status:"ACTIVE",
        ...(user.id===userId?{}:{role: { in: ["ADMIN", "MANAGER","CSR"] as ("ADMIN"|"MANAGER"|"CSR")[] }}),
      },
      select: { id: true, name: true },
    });
    if (!manager) return badRequestResponse("Invalid manager");

    const availability = await prisma.hiringManagerAvailability.findUnique({
      where: { userId: manager.id },
    });

    const company = await prisma.company.findUnique({
      where: { id: user.companyId },
      select: { timezone: true },
    });

    let calendarError=false;
    const previewSlots = await getHiringManagerSlots({
      companyId: user.companyId,
      managerUserId: manager.id,
      timeZone: company?.timezone,
    }).catch(()=>{calendarError=true;return []});

    return NextResponse.json({
      userId: manager.id,
      managerName: manager.name,
      timezone: company?.timezone ?? "America/Denver",
      weeklyHours: availability?.weeklyHours ?? DEFAULT_BUSINESS_HOURS,
      blockedSlots: availability?.blockedSlots ?? [],
      leadTimeHours: availability?.leadTimeHours ?? 2,
      calendarError,
      previewSlots: previewSlots.slice(0, 20),
    });
  } catch {
    return unauthorizedResponse();
  }
}

export async function PUT(request: NextRequest) {
  try {
    const user = await requireSessionUser();
    const scope=await hiringScope(user);
    if (!scope) return forbiddenResponse();
    const body = await request.json();
    const userId = String(body.userId ?? user.id).trim();

    if (user.role!=="ADMIN" && user.id!==userId) return forbiddenResponse();
    const manager = await prisma.user.findFirst({
      where: {
        id: userId,
        companyId: user.companyId,
        status:"ACTIVE",
        ...(user.id===userId?{}:{role: { in: ["ADMIN", "MANAGER","CSR"] as ("ADMIN"|"MANAGER"|"CSR")[] }}),
      },
    });
    if (!manager) return badRequestResponse("Invalid manager");

    const leadTimeHours =
      typeof body.leadTimeHours === "number" && Number.isFinite(body.leadTimeHours)
        ? Math.max(0, Math.min(72, Math.round(body.leadTimeHours)))
        : 2;

    if(body.weeklyHours && !Object.keys(DEFAULT_BUSINESS_HOURS).every(day=>{
      const h=body.weeklyHours[day];
      const valid=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;
      return h && typeof h.open==="boolean" && valid.test(h.start) && valid.test(h.end) && (!h.open||h.start<h.end);
    }))return badRequestResponse("Choose a valid start and end time for each day");
    if(user.id===userId && typeof body.sms==="boolean"){
      await prisma.$executeRaw`INSERT INTO hiring_calendar_preferences(user_id,sms_enabled) VALUES (${user.id},${body.sms}) ON CONFLICT(user_id) DO UPDATE SET sms_enabled=excluded.sms_enabled`;
    }
    const availability = await prisma.hiringManagerAvailability.upsert({
      where: { userId: manager.id },
      create: {
        companyId: user.companyId,
        userId: manager.id,
        weeklyHours: body.weeklyHours ?? DEFAULT_BUSINESS_HOURS,
        blockedSlots: body.blockedSlots ?? [],
        leadTimeHours,
      },
      update: {
        ...(body.weeklyHours !== undefined ? { weeklyHours: body.weeklyHours } : {}),
        ...(body.blockedSlots !== undefined ? { blockedSlots: body.blockedSlots } : {}),
        leadTimeHours,
      },
    });

    return NextResponse.json({
      userId: availability.userId,
      weeklyHours: availability.weeklyHours,
      blockedSlots: availability.blockedSlots,
      leadTimeHours: availability.leadTimeHours,
    });
  } catch {
    return unauthorizedResponse();
  }
}
