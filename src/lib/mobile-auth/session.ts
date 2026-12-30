import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { canAccessMobileApp } from "@/lib/employees";
import {
  generateRefreshToken,
  getRefreshTokenExpiry,
  hashRefreshToken,
  signMobileAccessToken,
  MOBILE_ACCESS_TOKEN_TTL_SECONDS,
} from "@/lib/mobile-auth/tokens";

export async function authenticateMobileUser(
  email: string,
  password: string,
  companyId?: string | null
) {
  const normalizedEmail = email.toLowerCase().trim();
  const users = await prisma.user.findMany({
    where: {
      email: normalizedEmail,
      status: "ACTIVE",
      passwordHash: { not: null },
      systemKind: null,
      ...(companyId ? { companyId } : {}),
    },
    select: {
      id: true,
      email: true,
      name: true,
      companyId: true,
      role: true,
      status: true,
      passwordHash: true,
      phone: true,
      lmsUserId: true,
      appleDemoAccount: true,
      company: { select: { id: true, name: true } },
    },
  });

  const matched = [];
  for (const user of users) {
    if (!user.passwordHash) continue;
    if (!(await bcrypt.compare(password, user.passwordHash))) continue;
    if (!canAccessMobileApp(user.role)) continue;
    matched.push(user);
  }

  if (!matched.length) {
    return { error: "Invalid email or password" as const };
  }

  if (!companyId && matched.length > 1) {
    return {
      error: "Select a company" as const,
      needsCompanyChoice: true as const,
      companies: matched.map((u) => ({
        companyId: u.companyId,
        companyName: u.company.name,
        userId: u.id,
      })),
    };
  }

  const user = matched[0]!;
  return { user };
}

export async function issueMobileSession(params: {
  userId: string;
  companyId: string;
  role: string;
  deviceName?: string;
}) {
  const { rawToken, tokenHash } = generateRefreshToken();
  const expiresAt = getRefreshTokenExpiry();

  const issued = await prisma.mobileSession.create({
    data: {
      userId: params.userId,
      companyId: params.companyId,
      deviceName: params.deviceName ?? null,
      refreshTokenHash: tokenHash,
      expiresAt,
      lastUsedAt: new Date(),
    },
  });

  const accessToken = await signMobileAccessToken({
    sub: params.userId,
    sid: issued.id,
    companyId: params.companyId,
    role: params.role,
  });

  return {
    accessToken,
    refreshToken: rawToken,
    expiresIn: MOBILE_ACCESS_TOKEN_TTL_SECONDS,
  };
}

export async function rotateMobileSession(refreshToken: string) {
  const tokenHash = hashRefreshToken(refreshToken);
  const session = await prisma.mobileSession.findFirst({
    where: {
      refreshTokenHash: tokenHash,
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: {
      user: {
        select: {
          id: true,
          companyId: true,
          role: true,
          status: true,
          email: true,
          name: true,
        },
      },
    },
  });

  if (!session?.user || session.user.status !== "ACTIVE") {
    return { error: "Invalid refresh token" as const };
  }
  if (!canAccessMobileApp(session.user.role)) {
    return { error: "This app is for technicians and admins only" as const };
  }

  const { rawToken, tokenHash: newHash } = generateRefreshToken();
  const expiresAt = getRefreshTokenExpiry();

  // Consume this exact refresh token once, retaining the revocation handle
  // used by an in-progress installation even as the access token rotates.
  const changed = await prisma.mobileSession.updateMany({
    where: { id: session.id, refreshTokenHash: tokenHash, revokedAt: null, expiresAt:{gt:new Date()} },
    data: { refreshTokenHash: newHash, expiresAt, lastUsedAt:new Date() },
  });
  if (changed.count !== 1) return { error: "Invalid refresh token" as const };

  const accessToken = await signMobileAccessToken({
    sub: session.user.id,
    sid: session.id,
    companyId: session.user.companyId,
    role: session.user.role,
  });

  return {
    accessToken,
    refreshToken: rawToken,
    expiresIn: MOBILE_ACCESS_TOKEN_TTL_SECONDS,
    user: session.user,
  };
}

export async function revokeMobileSession(refreshToken: string) {
  const tokenHash = hashRefreshToken(refreshToken);
  await prisma.mobileSession.updateMany({
    where: { refreshTokenHash: tokenHash, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
