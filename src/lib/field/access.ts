import { Channel, Prisma, Scope, VisitStatus } from "@prisma/client";
import { isFieldRole } from "@/lib/employees";
import { phoneLookupVariants } from "@/lib/inbox/phone";
import { prisma } from "@/lib/prisma";

export type FieldAccessUser = {
  id: string;
  companyId: string;
  role: string;
};

/** Crew ids the user belongs to (including as foreman). */
export async function getUserCrewIds(companyId: string, userId: string) {
  const [memberships, foremanCrews] = await Promise.all([
    prisma.crewMember.findMany({
      where: { userId, crew: { companyId } },
      select: { crewId: true },
    }),
    prisma.crew.findMany({
      where: { companyId, foremanUserId: userId },
      select: { id: true },
    }),
  ]);
  return [...new Set([...memberships.map((m) => m.crewId), ...foremanCrews.map((c) => c.id)])];
}

export type VisitAccessFields = {
  companyId: string;
  assignedUserId: string | null;
  additionalAssignees?: Array<{ userId: string }>;
  crewId: string | null;
  createdByUserId?: string | null;
};

export async function canAccessVisitAsField(
  user: FieldAccessUser,
  visit: VisitAccessFields
): Promise<boolean> {
  if (!isFieldRole(user.role)) return true;
  if (visit.companyId !== user.companyId) return false;
  if (visit.assignedUserId === user.id) return true;
  if (visit.additionalAssignees?.some((assignment) => assignment.userId === user.id)) return true;
  if (visit.createdByUserId && visit.createdByUserId === user.id) return true;
  if (visit.crewId) {
    const crewIds = await getUserCrewIds(user.companyId, user.id);
    if (crewIds.includes(visit.crewId)) return true;
  }
  return false;
}

export async function assertFieldVisitAccess(
  user: FieldAccessUser,
  visit: VisitAccessFields
): Promise<{ ok: true } | { ok: false; status: 403 | 404 }> {
  if (!isFieldRole(user.role)) return { ok: true };
  if (visit.companyId !== user.companyId) return { ok: false, status: 404 };
  const allowed = await canAccessVisitAsField(user, visit);
  return allowed ? { ok: true } : { ok: false, status: 403 };
}

/** Prisma OR filter for visits assigned to the tech (user or crew). */
export async function fieldVisitAssigneeWhere(companyId: string, userId: string) {
  const crewIds = await getUserCrewIds(companyId, userId);
  const or: Array<Record<string, unknown>> = [
    { assignedUserId: userId },
    { additionalAssignees: { some: { userId } } },
    { createdByUserId: userId },
  ];
  if (crewIds.length) {
    or.push({ crewId: { in: crewIds } });
  }
  return { companyId, OR: or };
}

const day = 86_400_000;

export function fieldHistoryWindow(user: FieldAccessUser, now = new Date()) {
  return isFieldRole(user.role) ? { gte: new Date(now.getTime() - 90 * day), lte: now } : undefined;
}

// Creating a job does not make its author a servicing technician.
export function serviceVisitWhere(user: FieldAccessUser, crewIds: string[], now = new Date()): Prisma.VisitWhereInput {
  return {
    companyId: user.companyId,
    OR: [
      { assignedUserId: user.id },
      { additionalAssignees: { some: { userId: user.id } } },
      { crewId: { in: crewIds } },
    ],
    AND: [{
      OR: [
        { status: { in: [VisitStatus.COMPLETED, VisitStatus.IN_PROGRESS, VisitStatus.PAUSED] },
          startAt: fieldHistoryWindow(user, now) },
        { status: { in: [VisitStatus.SCHEDULED, VisitStatus.EN_ROUTE, VisitStatus.IN_PROGRESS] },
          startAt: { gte: new Date(now.getTime() - 90 * day), lte: new Date(now.getTime() + 14 * day) }, endAt: { gte: now } },
      ],
    }],
  };
}

/** Keep non-customer tasks and limit linked jobs to the same eligible customer set. */
export async function fieldScheduleWhere(user: FieldAccessUser): Promise<Prisma.VisitWhereInput> {
  const assigned = await fieldVisitAssigneeWhere(user.companyId, user.id);
  if (!isFieldRole(user.role)) return assigned;
  return {
    companyId: user.companyId,
    AND: [
      assigned,
      { OR: [{ customerId: null }, { customer: { visits: { some: await eligibleVisitWhere(user) } } }] },
    ],
  };
}

async function eligibleVisitWhere(user: FieldAccessUser) {
  return serviceVisitWhere(user, await getUserCrewIds(user.companyId, user.id));
}

export async function listEligibleCustomerIdsForFieldSms(
  user: FieldAccessUser
): Promise<string[]> {
  if (!isFieldRole(user.role)) {
    return [];
  }

  const assigneeWhere = await eligibleVisitWhere(user);
  const visits = await prisma.visit.findMany({
    where: {
      ...assigneeWhere,
      customerId: { not: null },
    },
    select: { customerId: true },
    distinct: ["customerId"],
  });

  return visits
    .map((v) => v.customerId)
    .filter((id): id is string => Boolean(id));
}

export const FIELD_CUSTOMER_COMMS_FORBIDDEN =
  "You can only view conversations and calls for customers you serviced in the past 90 days or are scheduled to service in the next 14 days.";
export const FIELD_TEAM_SMS_FORBIDDEN =
  "You can only view team conversations you are involved in.";

export async function canAccessFieldCustomerComms(
  user: FieldAccessUser,
  customerId: string | null | undefined
) {
  if (!isFieldRole(user.role)) return true;
  if (!customerId) return false;
  const assigneeWhere = await eligibleVisitWhere(user);
  const visit = await prisma.visit.findFirst({
    where: {
      ...assigneeWhere,
      customerId,
    },
    select: { id: true },
  });
  return Boolean(visit);
}

/** Prisma filter for customer SMS/calls. `null` means no extra restriction. */
export async function fieldCustomerCommsWhere(user: FieldAccessUser) {
  if (!isFieldRole(user.role)) return null;
  const ids = await listEligibleCustomerIdsForFieldSms(user);
  return { customerId: { in: ids } };
}

/**
 * Office roles share every office-to-technician SMS thread. Field roles only
 * see threads sent to their phone number or threads in which they have sent a message.
 */
export async function fieldTeamSmsWhere(
  user: FieldAccessUser
): Promise<Prisma.ConversationWhereInput | null> {
  if (!isFieldRole(user.role)) return null;

  const employee = await prisma.user.findFirst({
    where: { id: user.id, companyId: user.companyId },
    select: { phone: true },
  });
  const phoneVariants = employee?.phone ? phoneLookupVariants(employee.phone) : [];
  const involvedIn: Prisma.ConversationWhereInput[] = [
    { messages: { some: { senderId: user.id } } },
  ];
  if (phoneVariants.length) {
    involvedIn.push({ participantPhone: { in: phoneVariants } });
  }
  return { OR: involvedIn };
}

export async function canAccessFieldSmsConversation(
  user: FieldAccessUser,
  conversation: { id: string; scope: string; customerId: string | null }
) {
  if (!isFieldRole(user.role)) return true;
  if (conversation.scope === Scope.EXTERNAL) {
    return canAccessFieldCustomerComms(user, conversation.customerId);
  }
  if (conversation.scope !== Scope.INTERNAL) return false;

  const teamWhere = await fieldTeamSmsWhere(user);
  const match = await prisma.conversation.findFirst({
    where: {
      id: conversation.id,
      companyId: user.companyId,
      channel: Channel.SMS,
      scope: Scope.INTERNAL,
      ...(teamWhere ?? {}),
    },
    select: { id: true },
  });
  return Boolean(match);
}
