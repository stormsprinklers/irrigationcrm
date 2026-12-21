import {z} from "zod";
const ids=z.array(z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/)).min(1).max(50);
export const reportInput=z.strictObject({
  report:z.enum(["staff","compensation","crews","areas","time_off","timesheets","clock_anomalies",
    "invoices","outstanding","payment_discrepancies","duplicate_invoices","plans","staff_activity","storm_activity",
    "duplicate_customers","uninvoiced_visits","schedule_risks","calls","messages","unanswered","unscheduled_estimates"]),
  employeeIds:ids.optional(), customerIds:ids.optional(), invoiceIds:ids.optional(),
  from:z.iso.datetime({offset:true}).optional(), until:z.iso.datetime({offset:true}).optional(),
  search:z.string().trim().min(1).max(100).optional(), offset:z.number().int().min(0).max(50000).optional(),
  minimumBalance:z.number().nonnegative().optional(), olderThanDays:z.number().int().min(0).max(3650).optional(),
  longShiftHours:z.number().positive().max(48).optional(), travelMiles:z.number().positive().optional(),
});
