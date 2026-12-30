import {materialReview,validateReport} from "@/lib/visits/material-report";
import { expireEnRouteVisits } from "@/lib/visits/en-route-timeout";
import {checkClock} from "@/lib/installation/work";
import { NextRequest, NextResponse } from "next/server";
import { TimeEventType, VisitStatus } from "@prisma/client";
import { badRequestResponse, requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { assertVisitCanComplete } from "@/lib/checklists/apply";
import { requireFieldVisitAccess } from "@/lib/field/visit-guard";
import {
  computeDrivingEta,
  MapsEtaError,
  resolveVisitDestination,
} from "@/lib/maps/eta";
import { buildEnRouteContext } from "@/lib/notifications/context";
import { ensureDefaultNotificationTemplates, sendOperationalNotification } from "@/lib/notifications/send";
import { onVisitCompleted } from "@/lib/notifications/visit-events";
import { completeMaintenancePlanVisit } from "@/lib/maintenance-plans/discounts";
import { prisma } from "@/lib/prisma";
import {
  activateLiveTracking,
  buildLiveTrackUrl,
  stopLiveTracking,
} from "@/lib/visits/live-tracking";
import { getVisitForCompany, serializeVisitDetail } from "@/lib/visits/queries";

type Params = { params: Promise<{ id: string }> };

const STATUS_MAP: Partial<Record<TimeEventType, VisitStatus>> = {
  EN_ROUTE: VisitStatus.EN_ROUTE,
  START: VisitStatus.IN_PROGRESS,
  PAUSE: VisitStatus.PAUSED,
  RESUME: VisitStatus.IN_PROGRESS,
  FINISH: VisitStatus.COMPLETED,
};

const CLEAR_ETA_TYPES = new Set<TimeEventType>([
  TimeEventType.START,
  TimeEventType.RESUME,
  TimeEventType.FINISH,
]);

const STOP_TRACKING_TYPES = new Set<TimeEventType>([
  TimeEventType.START,
  TimeEventType.FINISH,
]);

function parseOrigin(body: Record<string, unknown>) {
  const lat = Number(body.originLat);
  const lng = Number(body.originLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

export async function POST(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(request);
    const { id } = await params;
    await expireEnRouteVisits(user.companyId, id);
    const visit = await prisma.visit.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        customer: {
          select: {
            id: true,
            name: true,
            phone: true,
            email: true,
            address: true,
            city: true,
            state: true,
            zip: true,
          },
        },
        property: { select: { address: true, city: true, state: true, zip: true } },
        assignedUser: { select: { id: true, name: true } },
        company: {
          select: {
            name: true,
            timezone: true,
            portalSlug: true,
            bookingSlug: true,
            customerBaseUrl: true,
          },
        },
      },
    });
    if (!visit) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const access = await requireFieldVisitAccess(user, id);
    if (!access.ok) return access.response;

    const body = (await request.json()) as Record<string, unknown>;
    const type = body.type as TimeEventType;
    if (!Object.values(TimeEventType).includes(type)) {
      return badRequestResponse("Invalid time event type");
    }

    let etaWarning: string | undefined;
    const visitUpdate: {
      status?: VisitStatus;
      enRouteEtaSeconds?: number | null;
      enRouteEtaAt?: Date | null;
      enRouteCalculatedAt?: Date | null;
      enRouteOriginLat?: number | null;
      enRouteOriginLng?: number | null;
    } = {};

    const newStatus = STATUS_MAP[type];
    if (newStatus) {
      if (newStatus === VisitStatus.COMPLETED) {
        const checklistError = await assertVisitCanComplete(id, user.companyId);
        if (checklistError) return badRequestResponse(checklistError);
      }
      visitUpdate.status = newStatus;
    }

    if (CLEAR_ETA_TYPES.has(type)) {
      visitUpdate.enRouteEtaSeconds = null;
      visitUpdate.enRouteEtaAt = null;
      visitUpdate.enRouteCalculatedAt = null;
      visitUpdate.enRouteOriginLat = null;
      visitUpdate.enRouteOriginLng = null;
    }

    if (type === TimeEventType.EN_ROUTE) {
      const origin = parseOrigin(body);
      const destination = resolveVisitDestination(visit);

      if (!origin) {
        etaWarning = "Location unavailable — ETA not calculated.";
      } else if (!destination) {
        etaWarning = "Visit has no address — ETA not calculated.";
      } else {
        try {
          const eta = await computeDrivingEta({
            originLat: origin.lat,
            originLng: origin.lng,
            destinationAddress: destination,
          });
          visitUpdate.enRouteEtaSeconds = eta.durationInTrafficSeconds;
          visitUpdate.enRouteEtaAt = eta.arrivalAt;
          visitUpdate.enRouteCalculatedAt = new Date();
          visitUpdate.enRouteOriginLat = origin.lat;
          visitUpdate.enRouteOriginLng = origin.lng;
        } catch (err) {
          const message = err instanceof MapsEtaError ? err.message : "Failed to calculate ETA";
          etaWarning = message;
          console.error("Visit ETA error:", err);
        }
      }
    }

    const error = await prisma.$transaction(async tx=>{
      if(visit.estimateId){
        const blocked=await checkClock(tx,user.companyId,id,user.id,type,visit.status);
        if(blocked)return blocked;
      }
      const report = type === "FINISH" ? validateReport(await materialReview(tx,user.companyId,id),body.costReport) : null;
      if(type==="FINISH" && !report) return "Review the latest materials and submit a cost report before finishing.";
      const changed = await tx.visit.updateMany({where:{id,companyId:user.companyId,status:visit.status,
        ...(report ? {NOT:{status:VisitStatus.COMPLETED}} : {})}, data:visitUpdate});
      if(!changed.count)return "Visit status changed. Refresh the visit.";
      if(report) await tx.visitCostReport.create({data:{visitId:id,submittedBy:user.id,...report}});
      await tx.visitTimeEvent.create({data:{visitId:id,userId:user.id,type}});
      return null;
    });
    if(error)return badRequestResponse(error);

    let trackUrl: string | null = null;
    if (type === TimeEventType.EN_ROUTE) {
      const origin = parseOrigin(body);
      const activated = await activateLiveTracking({
        visitId: id,
        lat: origin?.lat ?? null,
        lng: origin?.lng ?? null,
      });
      if (activated.liveTrackToken) {
        trackUrl = buildLiveTrackUrl({
          portalSlug: visit.company.portalSlug,
          bookingSlug: visit.company.bookingSlug,
          customerBaseUrl: visit.company.customerBaseUrl,
          token: activated.liveTrackToken,
        });
      }
    } else if (STOP_TRACKING_TYPES.has(type)) {
      await stopLiveTracking(id);
    }

    if (visitUpdate.status === VisitStatus.COMPLETED) {
      await completeMaintenancePlanVisit(id);
      if (body.notifyCustomer !== false) void onVisitCompleted(id, user.companyId).catch((err) =>
        console.error("Visit completed notification error:", err)
      );
    }

    const updated = await getVisitForCompany(user.companyId, id);
    if (!updated) return NextResponse.json({ error: "Not found" }, { status: 404 });

    if (type === TimeEventType.EN_ROUTE && updated.customer?.phone) {
      await ensureDefaultNotificationTemplates(user.companyId);
      const technicianName = updated.assignedUser?.name ?? user.name;
      const destination = resolveVisitDestination(updated);
      void sendOperationalNotification({
        companyId: user.companyId,
        event: "VISIT_EN_ROUTE",
        recipient: {
          customerId: updated.customer.id,
          name: updated.customer.name,
          phone: updated.customer.phone,
          email: updated.customer.email,
        },
        context: buildEnRouteContext({
          customerName: updated.customer.name,
          companyName: visit.company.name,
          technicianName,
          visitTitle: updated.title,
          etaSeconds: updated.enRouteEtaSeconds,
          etaAt: updated.enRouteEtaAt,
          visitAddress: destination,
          timezone: visit.company.timezone,
          trackUrl,
        }),
        options: {
          visitId: id,
          technicianUserId: updated.assignedUser?.id ?? user.id,
          linkPlaceholders: trackUrl ? { track: trackUrl } : undefined,
        },
      }).catch((err) => console.error("VISIT_EN_ROUTE notification error:", err));
    }

    return NextResponse.json(await serializeVisitDetail(updated, { etaWarning }));
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    console.error("Visit time tracking error:", error);
    return NextResponse.json({ error: "Failed to update time tracking" }, { status: 500 });
  }
}

export async function GET(request: NextRequest, { params }: Params) {
  try {
    const user = await requireSessionUser(request);
    const { id } = await params;
    await expireEnRouteVisits(user.companyId, id);
    const events = await prisma.visitTimeEvent.findMany({
      where: { visit: { id, companyId: user.companyId } },
      orderBy: { occurredAt: "asc" },
      include: { user: { select: { id: true, name: true } } },
    });
    return NextResponse.json(events);
  } catch (error) {
    if (error instanceof Error && error.message === "Unauthorized") {
      return unauthorizedResponse();
    }
    console.error("Visit time events error:", error);
    return NextResponse.json({ error: "Failed to load time events" }, { status: 500 });
  }
}
