import { mcpConfig, mcpIdentity, scopes } from "@/lib/storm-ai/mcp";
import { stormAiToolsForRole } from "@/lib/storm-ai/permissions";
import { runStormAiTool } from "@/lib/storm-ai/execute";
import { sanitizeToolPayload } from "@/lib/storm-ai/prompt";
import { prisma } from "@/lib/prisma";

const lookup = new Set(["admin_report","suggest_route","list_work_options","search_customers","get_customer","get_customer_history","get_schedule",
  "get_availability","get_technician","get_invoice","get_unpaid_invoices","search_price_book","get_vehicles"]);
const versions = ["2025-11-25","2025-06-18","2025-03-26"];
export async function POST(req:Request) {
  const config = mcpConfig();
  if (!config) return new Response(null,{status:404});
  const origin = req.headers.get("origin");
  if (origin && origin!==config.base && origin!=="https://chatgpt.com") return new Response(null,{status:403});
  const identity = await mcpIdentity(req,config);
  if (!identity) return new Response(null,{status:401,headers:{
    "WWW-Authenticate":'Bearer resource_metadata="'+config.base+'/.well-known/oauth-protected-resource", scope="'+scopes.join(" ")+'"'
  }});
  const {user,propose} = identity;
  if (!req.headers.get("content-type")?.startsWith("application/json")) return new Response(null,{status:415});
  if (Number(req.headers.get("content-length"))>32000) return new Response(null,{status:413});
  const text = await req.text();
  if (text.length>32000) return new Response(null,{status:413});
  const msg = await Promise.resolve().then(()=>JSON.parse(text)).catch(()=>null);
  const id = msg?.id ?? null;
  const reply = (result:unknown) => Response.json({jsonrpc:"2.0",id,result});
  const fail = (code:number,message:string) => Response.json({jsonrpc:"2.0",id,error:{code,message}});
  if (msg?.jsonrpc!=="2.0" || typeof msg.method!=="string") return fail(-32600,"Invalid request");
  if (id===null && msg.method.startsWith("notifications/")) return new Response(null,{status:202});
  if (typeof id!=="string" && typeof id!=="number") return fail(-32600,"Request ID required");
  if (msg.method==="initialize") return reply({
    protocolVersion:versions.includes(msg.params?.protocolVersion)?msg.params.protocolVersion:versions[0],
    capabilities:{tools:{}},serverInfo:{name:"Radar",version:"1.0.0"},
    instructions:"Respond only to explicit requests. Financial and payroll access is read-only. Changes need separate approval in Radar. Show the returned review URL."
  });
  if (msg.method==="ping") return reply({});
  const tools = stormAiToolsForRole(user.role).map(t=>t.function)
    .filter(t=>lookup.has(t.name) || (propose && t.name.startsWith("propose_")));
  if (msg.method==="tools/list") return reply({tools:tools.map(t=>({
    name:t.name,description:t.description,inputSchema:t.parameters,
    annotations:{readOnlyHint:lookup.has(t.name),destructiveHint:false,openWorldHint:!lookup.has(t.name)}
  }))});
  if (msg.method!=="tools/call") return fail(-32601,"Method unavailable");
  const name = msg.params?.name;
  if (!tools.some(t=>t.name===name)) return fail(-32602,"Tool unavailable");
  const args = msg.params.arguments ?? {};
  if (typeof args!=="object" || Array.isArray(args)) return fail(-32602,"Invalid arguments");
  const audit = {companyId:user.companyId,userId:user.id,model:"storm-mcp"};
  if (await prisma.stormAiAuditLog.count({where:{...audit,createdAt:{gt:new Date(Date.now()-60000)}}})>=30)
    return new Response(null,{status:429,headers:{"Retry-After":"60"}});
  const entry = await prisma.stormAiAuditLog.create({data:{...audit,question:name,ok:false}});
  const result = await runStormAiTool(user,name,args,{source:"ChatGPT"});
  await prisma.stormAiAuditLog.update({where:{id:entry.id},data:{ok:result.ok}});
  return reply({isError:!result.ok,content:[{type:"text",text:result.ok?
    JSON.stringify(sanitizeToolPayload(result.data,24000)):"Unavailable. Check record IDs and arguments."}]});
}
