import { createRemoteJWKSet, jwtVerify } from "jose";
import { getAppBaseUrl } from "@/lib/app-url";
import { prisma } from "@/lib/prisma";

const readScope = "radar.read";
const proposeScope = "radar.propose";
// Auth0 handles renewal. offline_access never confers Radar privileges.
export const scopes = [readScope, proposeScope, "offline_access"] as const;

export function radarGrant(scope: string) {
  const granted = scope.split(" ");
  return granted.includes(readScope) ? { propose: granted.includes(proposeScope) } : null;
}
export function mcpConfig() {
  const {STORM_MCP_ISSUER:issuer,STORM_MCP_JWKS:jwks,STORM_MCP_SUBJECT:subject,
    STORM_MCP_USER_ID:userId,STORM_MCP_COMPANY_ID:companyId,STORM_MCP_CLIENT_ID:clientId} = process.env;
  const base = process.env.NEXT_PUBLIC_APP_URL ? getAppBaseUrl() : "";
  const https = (value:string) => {
    try {
      const url=new URL(value);
      return url.protocol==="https:" && !url.username && !url.password && !url.search && !url.hash;
    } catch { return false; }
  };
  if (process.env.STORM_MCP_ENABLED !== "true" || !issuer || !jwks || !subject || !userId ||
    !companyId || !clientId || ![issuer,jwks,base].every(https) || new URL(base).origin!==base) return null;
  return {issuer,jwks,subject,userId,companyId,clientId,base,resource:base+"/api/public/storm-mcp"};
}
let keys:ReturnType<typeof createRemoteJWKSet> | undefined;
export async function mcpIdentity(req:Request, config:NonNullable<ReturnType<typeof mcpConfig>>) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([^ ]+)$/i)?.[1];
  if (!token) return null;
  keys ??= createRemoteJWKSet(new URL(config.jwks));
  const verified = await jwtVerify(token,keys,{issuer:config.issuer,audience:config.resource,
    subject:config.subject,algorithms:["RS256","ES256"],requiredClaims:["exp","iat","sub"],maxTokenAge:"1h"}).catch(()=>null);
  if (!verified) return null;
  const {payload} = verified;
  if ((payload.azp!=null && payload.azp!==config.clientId) ||
    (payload.client_id ?? payload.azp)!==config.clientId || typeof payload.scope!=="string") return null;
  const grant = radarGrant(payload.scope);
  if (!grant) return null;
  const user = await prisma.user.findFirst({where:{id:config.userId,companyId:config.companyId,
    status:"ACTIVE",role:"ADMIN",systemKind:null,company:{showStormAiFab:true}},
    select:{id:true,role:true,companyId:true,email:true,name:true}});
  return user && {user,propose:grant.propose};
}
