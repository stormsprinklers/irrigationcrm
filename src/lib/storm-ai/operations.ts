import { z } from "zod";
import type { StormAiOpenAiTool } from "./types";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const title = z.string().trim().min(1).max(180);
const message = z.string().trim().min(1).max(4000);
const date = z.iso.datetime({ offset: true });
const amount = z.number().positive().max(999999).multipleOf(0.01);
const phone = z.string().regex(/^\+?[0-9 ()-]{7,24}$/);
const contact = {
  phone: phone.optional(), email: z.email().optional(), address: title.optional(),
  city: title.optional(), state: title.optional(), zip: title.optional(),
};
const slot = { startAt: date, endAt: date };
const office = ["ADMIN", "MANAGER", "CSR"];
const management = ["ADMIN", "MANAGER"];
function operation(label: string, fields: z.ZodRawShape, roles = office) {
  return { label, schema: z.strictObject(fields), roles };
}
export const operations = {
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
  create_estimate: operation("Create draft estimate", { customerId: id, propertyId: id }),
  send_estimate: operation("Send estimate and link with configured Radar follow-ups", { estimateId: id, channel: z.enum(["sms","email"]), message, subject: title.optional() }),
  create_invoice: operation("Generate invoice from current visit charges", { visitId: id }),
  send_invoice: operation("Send invoice using Radar delivery settings", { invoiceId: id }),
  remind_invoice: operation("Send invoice reminder using Radar delivery settings", { invoiceId: id }),
  record_payment: operation("Sync visit invoice and record manual payment up to outstanding balance, including configured receipt and staff notifications", { visitId: id, method: z.enum(["CASH","CHECK"]), amount }, management),
  enroll_plan: operation("Create draft maintenance plan enrollment", { customerId: id, propertyId: id, templateId: id, billingFrequency: z.enum(["ANNUAL","MONTHLY","QUARTERLY","MULTI_YEAR_UPFRONT"]), autoRenew: z.boolean() }, management),
  update_price: operation("Change price book unit price", { itemId: id, unitPrice: amount }, ["ADMIN"]),
  create_task: operation("Create shared office to-do, optionally label it with an employee name", { title, employeeId:id.optional(), notes: message.optional() }),
  log_service: operation("Log vehicle service", { vehicleId: id, title, performedAt: date, mileageAtService: z.number().int().nonnegative(), cost: amount.optional(), isOilChange: z.boolean() }, management),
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
  if (key === "update_customer" && Object.keys(data).length < 2) throw Error("No changes");
  if (data.startAt && Date.parse(String(data.startAt)) >= Date.parse(String(data.endAt))) throw Error("Invalid time");
  return data;
}
export const proposalTools: StormAiOpenAiTool[] = Object.entries(operations).map(([key, op]) => {
  const parameters = z.toJSONSchema(op.schema, {target:"draft-7", io:"input"});
  delete parameters.$schema;
  return { type:"function", function: { name:"propose_"+key, parameters,
    description: "Request review only. "+op.label+". Never executes. Use only on explicit request. Return the review URL." } };
});
