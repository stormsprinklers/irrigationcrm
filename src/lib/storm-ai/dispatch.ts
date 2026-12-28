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
  const {customerId,visitId,...fields} = data;
  switch(operation) {
    case "google_post": {
      if (data.delivery === "schedule") {
        return (await import("@/app/api/marketing/google-business/scheduled-posts/route")).POST(request(fields));
      }
      if (data.delivery !== "publish_now" || data.time || data.zone) throw Error("Invalid delivery");
      return (await import("@/app/api/marketing/google-business/local-posts/route")).POST(request(fields));
    }
    case "create_employee": {
      const { POST } = await import("@/app/api/settings/employees/route");
      return POST(request({...fields,omitPayDefaults:true}));
    }
    case "create_customer": return (await import("@/app/api/customers/route")).POST(request(fields));
    case "update_customer": return (await import("@/app/api/customers/[id]/route")).PATCH(request(fields,"PATCH"),params(customerId));
    case "book_job": return (await import("@/app/api/schedule/jobs/route")).POST(request({...data,notifyCustomer:false}));
    case "assign":
    case "reschedule":
    case "cancel": return (await import("@/app/api/schedule/jobs/[id]/route")).PATCH(
      request(operation==="cancel"?{status:"CANCELLED"}:{...fields,notifyCustomer:false},"PATCH"),params(visitId));
    case "add_note": return (await import("@/app/api/visits/[id]/notes/route")).POST(request(fields),params(visitId));
    case "edit_employee":
    case "archive_employee":
    case "change_staff_role":
    case "set_availability":
    case "decide_time_off":
    case "resend_setup":
    case "crew_membership":
    case "area_membership":
      return (await import("./staff")).applyStaffChange(operation, data, reviewId);
    case "create_task": return (await import("@/app/api/home/todos/route")).POST(request({title:employee ? employee.name+" - "+fields.title : fields.title,notes:fields.notes}));
    case "send_sms": return (await import("@/app/api/inbox/sms/conversations/route")).POST(request({...data,to:customer?.phone}));
    case "send_email": return (await import("@/app/api/inbox/email/route")).POST(request({...data,to:customer?.email}));
    case "call_customer": return Response.json({dial:customer?.phone});
  }
}
