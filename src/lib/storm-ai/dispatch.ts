import { NextRequest } from "next/server";
import { getAppBaseUrl } from "@/lib/app-url";
import type { Operation } from "./operations";

// Only the browser confirmation endpoint imports this module. Reuse Radar's
// authenticated handlers and business rules, never a model-supplied URL.
export async function dispatch(operation: Operation, data: Record<string,string|number|boolean>,
  customer: {phone?:string;email?:string} | undefined, reviewId:string, employee?:{name:string}):Promise<Response> {
  const request = (body:object, method="POST") => new NextRequest(getAppBaseUrl()+"/api/storm-ai/review", {
    method, headers:{"content-type":"application/json"},body:JSON.stringify(body)
  });
  const params = (id:unknown) => ({params:Promise.resolve({id:String(id)})});
  const {customerId,visitId,invoiceId,estimateId,itemId,vehicleId,...fields} = data;
  switch(operation) {
    case "create_customer": return (await import("@/app/api/customers/route")).POST(request(fields));
    case "update_customer": return (await import("@/app/api/customers/[id]/route")).PATCH(request(fields,"PATCH"),params(customerId));
    case "book_job": return (await import("@/app/api/schedule/jobs/route")).POST(request({...data,notifyCustomer:false}));
    case "assign":
    case "reschedule":
    case "cancel": return (await import("@/app/api/schedule/jobs/[id]/route")).PATCH(
      request(operation==="cancel"?{status:"CANCELLED"}:{...fields,notifyCustomer:false},"PATCH"),params(visitId));
    case "add_note": return (await import("@/app/api/visits/[id]/notes/route")).POST(request(fields),params(visitId));
    case "create_estimate": return (await import("@/app/api/estimates/route")).POST(request(data));
    case "send_estimate": return (await import("@/app/api/estimates/[id]/send/route")).POST(request(fields),params(estimateId));
    case "create_invoice": return (await import("@/app/api/visits/[id]/invoice/route")).POST(request({send:false}),params(visitId));
    case "send_invoice": return (await import("@/app/api/invoices/[id]/send/route")).POST(request({}),params(invoiceId));
    case "remind_invoice": return (await import("@/app/api/invoices/[id]/remind/route")).POST(request({}),params(invoiceId));
    case "record_payment": return (await import("@/app/api/payments/manual/route")).POST(request({...data,idempotencyKey:reviewId}));
    case "enroll_plan": return (await import("@/app/api/maintenance-plans/enrollments/route")).POST(request(data));
    case "update_price": return (await import("@/app/api/price-book/items/[id]/route")).PATCH(request(fields,"PATCH"),params(itemId));
    case "create_task": return (await import("@/app/api/home/todos/route")).POST(request({title:employee ? employee.name+" - "+fields.title : fields.title,notes:fields.notes}));
    case "log_service": return (await import("@/app/api/vehicles/[id]/service/route")).POST(request(fields),params(vehicleId));
    case "send_sms": return (await import("@/app/api/inbox/sms/conversations/route")).POST(request({...data,to:customer?.phone}));
    case "send_email": return (await import("@/app/api/inbox/email/route")).POST(request({...data,to:customer?.email}));
    case "call_customer": return Response.json({dial:customer?.phone});
  }
}
