import { randomUUID } from "node:crypto";
import { getToken } from "next-auth/jwt";
import { getAuthSecret } from "@/lib/auth-secret";
import { requireSessionUser } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

const idleMs = 15 * 60_000;
export function liveSession(user: {id:string;companyId:string;sessionId:string}) {
  return {
    id: user.sessionId, companyId: user.companyId, userId: user.id, revokedAt: null,
    expiresAt: {gt: new Date()}, lastUsedAt: {gt: new Date(Date.now() - idleMs)},
  };
}

// Use the same authenticated account/role checks as other Radar routes.
// Native launches must also be tied to a revocable refresh session.
export async function installationUser(req: Request) {
  const user = await requireSessionUser(req);
  if (user.trueRole) throw Error("Role preview");
  if (user.sessionId) {
    const where = liveSession({...user,sessionId:user.sessionId});
    if (!await prisma.mobileSession.findFirst({where, select:{id:true}})) throw Error("Session expired");
  } else if (req.headers.get("authorization")?.startsWith("Bearer ")) {
    throw Error("Refresh required");
  }
  return user;
}

// Web sessions normally use encrypted Auth.js cookies. Only a launch needs
// a server-side lease so the separate Designer origin can check revocation.
export async function launchSession(req: Request, user: Awaited<ReturnType<typeof installationUser>>) {
  if (user.sessionId) return user.sessionId;
  const jwt = await getToken({req, secret:getAuthSecret(), secureCookie:new URL(req.url).protocol === "https:"});
  const login = jwt?.installationLogin ?? jwt?.jti;
  if (!jwt || !login || jwt.mobileWebExpiresAt || jwt.id !== user.id || jwt.companyId !== user.companyId ||
    jwt.role !== user.role || jwt.trueRole || !jwt.exp) throw Error("Sign in to Radar again");
  const lease = await prisma.mobileSession.create({
    data: {
      id: "install:" + login + ":" + randomUUID(), companyId:user.companyId, userId:user.id,
      deviceName:"Full Installation", refreshTokenHash:"disabled:" + randomUUID(), lastUsedAt:new Date(),
      expiresAt:new Date(Math.min(jwt.exp*1000,Date.now()+2*60*60_000)),
    },
    select:{id:true},
  });
  return lease.id;
}
