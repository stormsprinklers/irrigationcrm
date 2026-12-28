import { z } from "zod";
import type { StormAiOpenAiTool } from "./types";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const title = z.string().trim().min(1).max(180);
const message = z.string().trim().min(1).max(4000);
const date = z.iso.datetime({ offset: true });
const phone = z.string().regex(/^\+?[0-9 ()-]{7,24}$/);
const contact = {
  phone: phone.optional(), email: z.email().optional(), address: title.optional(),
  city: title.optional(), state: title.optional(), zip: title.optional(),
};
const slot = { startAt: date, endAt: date };
const office = ["ADMIN", "MANAGER", "CSR"];
const staffRole = z.enum(["MANAGER","CSR","TECH","INSTALLER","SALES","MARKETER","SOCIAL_MEDIA_MANAGER","BULB_PREP"]);
const division = z.enum(["SERVICE","INSTALL","HOLIDAY_LIGHTS"]);
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const admin = ["ADMIN"];
function operation(label: string, fields: z.ZodRawShape, roles = office) {
  return { label, schema: z.strictObject(fields), roles };
}
export const operations = {
  google_post: operation("Publish or schedule a public Google Business Profile post after confirmation", {
    summary: z.string().trim().min(1).max(1500),
    delivery: z.enum(["publish_now", "schedule"]).describe("Use publish_now only when immediate publication is requested."),
    time: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/).optional()
      .describe("For schedule only. Future company local time YYYY-MM-DDTHH:mm."),
    zone: z.string().trim().min(1).max(80).optional().describe("Required only for schedule. Use the company time zone from get_google_posts."),
    photoId: z.string().regex(/^(media:)?[A-Za-z0-9_-]{1,100}$/).optional()
      .describe("Optional Radar visit image ID or media:ID from this company's library. Never a URL."),
  }, admin),
  create_employee: operation("Create staff account, sync to Learning and email password setup", {
    firstName: title, lastName: title, email: z.email().max(254), phone: phone.optional(),
    role: staffRole, division: division.optional(), title: title.optional(),
  }, admin),
  edit_employee: operation("Update staff profile", { employeeId:id, firstName:title.optional(), lastName:title.optional(),
    title:title.optional(), division:division.optional() },admin),
  archive_employee: operation("Archive staff and revoke Radar access", {employeeId:id},admin),
  change_staff_role: operation("Change staff access", {employeeId:id, role:staffRole},admin),
  set_availability: operation("Replace weekly availability for selected weekdays, other days off", {
    employeeId:id, weekdays:z.string().regex(/^[0-6]{1,7}$/).describe("Working days as digits, 0 Sunday to 6 Saturday. 12345 means Monday to Friday"),
    startTime:clock, endTime:clock },admin),
  decide_time_off: operation("Review pending non-payroll time off", {employeeId:id, requestId:id,
    status:z.enum(["APPROVED","DENIED"]), reviewNotes:title.optional()},admin),
  resend_setup: operation("Resend setup email to an employee who has not set a password", {employeeId:id},admin),
  crew_membership: operation("Change crew membership", {employeeId:id, crewId:id, membership:z.enum(["add","remove"])},admin),
  area_membership: operation("Change service area membership", {employeeId:id, serviceAreaId:id, membership:z.enum(["add","remove"])},admin),
  create_customer: operation("Create customer", { name: title, ...contact }),
  update_customer: operation("Update customer", { customerId: id, name: title.optional(), ...contact }),
  book_job: operation("Create and schedule job without sending a booking notice", {
    title, customerId: id, propertyId: id, assignedUserId: id, ...slot,
    division: z.enum(["SERVICE","INSTALL","HOLIDAY_LIGHTS"]),
  }),
  reschedule: operation("Move appointment without sending a rescheduling notice", { visitId: id, ...slot }),
  assign: operation("Replace technician assignment", { visitId: id, assignedUserId: id }),
  cancel: operation("Cancel appointment and trigger Radar cancellation notifications", { visitId: id }),
  add_note: operation("Add visit note", { visitId: id, body: message }, [...office, "TECH", "INSTALLER"]),
  create_task: operation("Create shared office to-do, optionally label it with an employee name", { title, employeeId:id.optional(), notes: message.optional() }),
  send_sms: operation("Text customer at saved phone", { customerId: id, body: message }),
  send_email: operation("Email customer at saved address", { customerId: id, subject: title, bodyText: message }),
  call_customer: operation("Open dialer for a staff call to the saved phone", { customerId: id }),
};
export type Operation = keyof typeof operations;
export function allowedOperation(role: string, key: string): key is Operation {
  return Object.hasOwn(operations,key) && operations[key as Operation].roles.includes(role);
}
export function parseOperation(role: string, key: string, input: unknown) {
  if (!allowedOperation(role,key)) throw Error("Forbidden");
  const data = operations[key].schema.parse(input) as Record<string, string | number | boolean>;
  if (key === "google_post" && (data.delivery === "schedule" ? !data.time || !data.zone : data.time || data.zone))
    throw Error("Check delivery time and zone");
  if (key === "create_employee") data.email = String(data.email).toLowerCase();
  if (key === "edit_employee" && Object.keys(data).length < 2) throw Error("No changes");
  if (key === "set_availability" && (String(data.startTime) >= String(data.endTime) ||
    new Set(String(data.weekdays)).size !== String(data.weekdays).length)) throw Error("Invalid working hours");
  if (key === "update_customer" && Object.keys(data).length < 2) throw Error("No changes");
  if (data.startAt && Date.parse(String(data.startAt)) >= Date.parse(String(data.endAt))) throw Error("Invalid time");
  return data;
}
export const bulkInput = z.strictObject({
  operation: z.enum(["create_employee","edit_employee","archive_employee","change_staff_role","set_availability",
    "decide_time_off","resend_setup","crew_membership","area_membership","create_customer","update_customer",
    "book_job","reschedule","assign","cancel","add_note","create_task","send_sms","send_email"]),
  items: z.array(z.record(z.string(),z.union([z.string(),z.number(),z.boolean()]))).min(2).max(20),
});
export function parseBulk(role:string, input:unknown) {
  if (role!=="ADMIN") throw Error("Forbidden");
  const {operation,items}=bulkInput.parse(input);
  const parsed=items.map(item=>parseOperation(role,operation,item));
  const keys=parsed.map(p=>p.requestId ?? p.employeeId ?? p.visitId ?? p.customerId ?? p.email ?? JSON.stringify(p));
  if (new Set(keys).size!==parsed.length) throw Error("Duplicate target");
  return {operation,items:parsed};
}
export const proposalTools: StormAiOpenAiTool[] = Object.entries(operations).map(([key, op]) => {
  const parameters = z.toJSONSchema(op.schema, {target:"draft-7", io:"input"});
  delete parameters.$schema;
  return { type:"function", function: { name:"propose_"+key, parameters,
    description: "Request review only. "+op.label+". Never executes. Use only on explicit request. Return the review URL." } };
});
