import { mcpConfig, scopes } from "@/lib/storm-ai/mcp";
export async function GET() {
  const config = mcpConfig();
  if (!config) return new Response(null,{status:404});
  return Response.json({resource:config.resource,authorization_servers:[config.issuer],
    scopes_supported:scopes,bearer_methods_supported:["header"]});
}
