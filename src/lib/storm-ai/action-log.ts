import type { Prisma } from "@prisma/client";
import { addZonedDays, zonedWallTimeInputToUtc } from "@/lib/datetime/zoned";
import type { Operation } from "./operations";

export const actionNames: Record<Operation, string> & Record<string,string> = {
  google_post: "Publish or schedule Google Business Profile post",
  edit_employee:"Update staff profile", archive_employee:"Archive employee", change_staff_role:"Change staff role",
  set_availability:"Replace working week", decide_time_off:"Review time off", resend_setup:"Resend invitation",
  crew_membership:"Change crew membership", area_membership:"Change service area membership",
  create_employee: "Create staff account and send setup email",
  create_customer: "Create customer", update_customer: "Update customer",
  book_job: "Book job", reschedule: "Reschedule visit", assign: "Assign technician",
  cancel: "Cancel visit", add_note: "Add visit note", create_estimate: "Create estimate",
  send_estimate: "Send estimate", create_invoice: "Create invoice", send_invoice: "Send invoice",
  remind_invoice: "Send payment reminder", record_payment: "Record payment",
  enroll_plan: "Start plan enrollment", update_price: "Change price",
  create_task: "Create office task", log_service: "Log vehicle service",
  send_sms: "Send text", send_email: "Send email", call_customer: "Open dialer",
};

export const statuses = {
  accepted: "Accepted by Radar",
  setup_email_failed: "Account created, setup email failed",
  dial_requested: "Dialer requested",
  processing: "Processing",
  check_result: "Needs verification",
  rejected: "Rejected",
  pending: "Awaiting approval",
  expired: "Expired",
};

export function actionStatus(state: string, created: Date, cutoff: Date) {
  if (state === "pending" && created <= cutoff) return "expired";
  return state;
}

export type Filters = { employee?: string; action?: string; status?: string; from?: string; to?: string };

export function logWhere(companyId: string, filters: Filters, zone: string, cutoff: Date): Prisma.StormAiReviewWhereInput {
  const where: Prisma.StormAiReviewWhereInput = { companyId };
  if (filters.employee) where.userId = filters.employee;
  if (filters.action && Object.hasOwn(actionNames, filters.action)) where.operation = filters.action;
  const dates: Prisma.DateTimeFilter = {};
  if (filters.from) dates.gte = zonedWallTimeInputToUtc(filters.from, zone);
  if (filters.to) dates.lt = addZonedDays(zonedWallTimeInputToUtc(filters.to, zone), 1, zone);
  if (filters.status === "pending" || filters.status === "expired") {
    where.state = "pending";
    if (filters.status === "pending") dates.gt = cutoff;
    else dates.lte = cutoff;
  } else if (filters.status && Object.hasOwn(statuses, filters.status)) {
    where.state = filters.status;
  }
  where.createdAt = dates;
  return where;
}

function record(value: Prisma.JsonValue | undefined): Prisma.JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function actionTarget(snapshot: Prisma.JsonValue, payload: Prisma.JsonValue) {
  const s = record(snapshot);
  const p = record(payload);
  const vehicle = record(s.vehicle);
  return [
    record(s.customer).name ?? p.name,
    record(s.visit).title ?? p.title ?? p.subject,
    record(s.invoice).invoiceNumber, record(s.estimate).estimateNumber,
    record(s.technician).name, record(s.employee).name, record(s.plan).name,
    record(s.item).name, [vehicle.make, vehicle.model].filter(Boolean).join(" "),
  ].filter(Boolean).join(" · ");
}
