import type { FieldAccessUser } from "./access";
import { isFieldRole } from "@/lib/employees";
import { getUserCrewIds, serviceVisitWhere } from "@/lib/field/access";
import { phonesMatch } from "@/lib/inbox/phone";
import { hasRecentSmsActivity } from "@/lib/inbox/sms-inbox-state";
import { WEBSITE_FORM_SMS_BODY_STARTS_WITH } from "@/lib/inbox/website-leads";
import { prisma } from "@/lib/prisma";

const day = 86_400_000;
const pageSize = 250;

export async function offlineMessages(user: FieldAccessUser, after: string | null, now = new Date(), db = prisma, crews = getUserCrewIds) {
  const field = isFieldRole(user.role);
  const expires = new Map<string, number>();
  if (field) {
    const visits = await db.visit.findMany({
      where: { ...serviceVisitWhere(user, await crews(user.companyId, user.id), now), customerId: { not: null } },
      select: { customerId: true, status: true, startAt: true, endAt: true },
    });
    for (const visit of visits) {
      if (!visit.customerId) continue;
      const until = ["COMPLETED", "IN_PROGRESS", "PAUSED"].includes(visit.status)
        ? visit.startAt.getTime() + 90 * day : visit.endAt.getTime();
      expires.set(visit.customerId, Math.max(expires.get(visit.customerId) ?? 0, until));
    }
  }
  const blocked = field ? [] : (await db.blockedContact.findMany({
    where: { companyId: user.companyId, phone: { not: null } }, select: { phone: true },
  })).flatMap(row => row.phone ? [row.phone] : []);
  const rows = await db.message.findMany({
    where: {
      ...(after ? { id: { gt: after } } : {}),
      sentAt: { gte: new Date(now.getTime() - 7 * day), lte: now },
      conversation: {
        companyId: user.companyId, channel: "SMS",
        ...(field ? { scope: "EXTERNAL", customerId: { in: [...expires.keys()] } } : {
          OR: [{ scope: "INTERNAL" }, { scope: "EXTERNAL", OR: [
            { participantPhone: null }, { participantPhone: { notIn: blocked } },
          ] }],
        }),
      },
      ...(field ? {} : { NOT: { body: { startsWith: WEBSITE_FORM_SMS_BODY_STARTS_WITH } } }),
    },
    orderBy: { id: "asc" }, take: pageSize,
    select: {
      id: true, direction: true, body: true, sentAt: true, readAt: true, deliveryStatus: true,
      sender: { select: { id: true, name: true } },
      media: { select: { id: true, fileName: true, blobUrl: true, mimeType: true, sizeBytes: true } },
      conversation: { select: {
        id: true, title: true, participantPhone: true, scope: true, smsOpen: true, lastMessageAt: true,
        customer: { select: { id: true, name: true, phone: true } },
      } },
    },
  });
  const messages = rows.flatMap(({ conversation, readAt, ...message }) => {
    const { customer, participantPhone, scope, smsOpen, ...summary } = conversation;
    if (field && (!customer || !expires.has(customer.id) ||
        (participantPhone && customer.phone && !phonesMatch(participantPhone, customer.phone)))) return [];
    const folder = field ? "field" : scope === "INTERNAL" ? "team"
      : smsOpen !== false && hasRecentSmsActivity(summary.lastMessageAt, now) ? "open" : "general";
    return [{
      folder, message, unread: !readAt && message.direction === "INBOUND",
      conversation: { ...summary, customer, participantPhone },
      expiresAt: field && customer ? expires.get(customer.id) : null,
    }];
  });
  return { messages, next: rows.length === pageSize ? rows[rows.length - 1].id : null };
}
