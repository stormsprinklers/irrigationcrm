import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { verifyMobileAccessToken } from "@/lib/mobile-auth/tokens";
import { effectiveSessionRole, hasValidAdminPreview } from "@/lib/auth/effective-role";

export type SessionUser = {
  sessionId?: string;
  id: string;
  email: string;
  name: string;
  companyId: string;
  /** Effective role (preview role when role preview is active). */
  role: string;
  /** Real DB role while previewing; omitted when not previewing. */
  trueRole?: string;
};

function bearerFromAuthHeader(authHeader: string | null): string | null {
  if (!authHeader?.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return token || null;
}

async function getBearerFromHeaders(): Promise<string | null> {
  try {
    const headerList = await headers();
    return bearerFromAuthHeader(headerList.get("authorization"));
  } catch {
    return null;
  }
}

export async function userFromBearerToken(token: string): Promise<SessionUser | null> {
  const claims = await verifyMobileAccessToken(token);
  if (!claims) return null;

  const user = await prisma.user.findUnique({
    where: { id: claims.sub },
    select: {
      id: true,
      email: true,
      name: true,
      companyId: true,
      role: true,
      status: true,
    },
  });

  if (!user || user.status !== "ACTIVE") return null;
  if (user.companyId !== claims.companyId || user.role !== claims.role) return null;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    companyId: user.companyId,
    role: user.role,
    ...(claims.sid ? {sessionId:claims.sid} : {}),
  };
}

export async function getSessionUser(request?: Request): Promise<SessionUser | null> {
  // Native requests may carry cookies left by an embedded CRM tool. The explicit
  // bearer identity must win, including when expired (so iOS can refresh it).
  const bearer = request
    ? bearerFromAuthHeader(request.headers.get("authorization"))
    : await getBearerFromHeaders();
  if (bearer) return userFromBearerToken(bearer);
  const session = await auth();
  if (session?.user?.id && session.user.companyId) {
    const current = await prisma.user.findFirst({
      where: {
        id: session.user.id,
        companyId: session.user.companyId,
        status: "ACTIVE",
        systemKind: null,
      },
      select: {
        id: true,
        email: true,
        name: true,
        companyId: true,
        role: true,
      },
    });
    if (!current) return null;
    const previewing = hasValidAdminPreview({
      tokenTrueRole: session.user.trueRole,
      currentRole: current.role,
    });
    return {
      id: current.id,
      email: current.email,
      name: current.name,
      companyId: current.companyId,
      role: effectiveSessionRole({
        tokenRole: session.user.role,
        tokenTrueRole: session.user.trueRole,
        currentRole: current.role,
      }),
      ...(previewing ? { trueRole: "ADMIN" } : {}),
    };
  }

  return null;
}

export async function requireSessionUser(request?: Request) {
  const user = await getSessionUser(request);
  if (!user) {
    throw new Error("Unauthorized");
  }
  return user;
}

export function unauthorizedResponse() {
  return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
}

export function badRequestResponse(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

export function forbiddenResponse(message = "Forbidden") {
  return NextResponse.json({ error: message }, { status: 403 });
}

/** Block service technicians and installers from office-only API actions. */
export function forbiddenForFieldRole(role: string) {
  if (role === "TECH" || role === "INSTALLER") {
    return forbiddenResponse();
  }
}

export function notFoundResponse(message = "Not found") {
  return NextResponse.json({ error: message }, { status: 404 });
}
