import type { IntegrationType } from "@prisma/client";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { extractIntegrationKey, hashIntegrationKey, integrationMethodAllowed } from "./keys";
import {
  AFFILIATE_DAILY_REQUEST_LIMIT,
  checkAffiliateDailyRateLimit,
  checkIntegrationRateLimit,
} from "./rate-limit";

export type IntegrationContext = {
  companyId: string;
  credentialId: string;
  type: IntegrationType;
  ownerUserId: string | null;
};

export async function authenticateIntegration(
  request: Request,
  expectedType: IntegrationType,
  traffic?: "crawler" | "booking-availability" | "booking-submit"
): Promise<IntegrationContext | NextResponse> {
  const rawKey = extractIntegrationKey(request);
  if (!rawKey) {
    return NextResponse.json({ error: "Missing integration key" }, { status: 401 });
  }

  const keyHash = hashIntegrationKey(rawKey);
  const credential = await prisma.integrationCredential.findFirst({
    where: { keyHash, enabled: true },
    include: { company: { select: { timezone: true } } },
  });

  if (!credential) {
    return NextResponse.json({ error: "Invalid integration key" }, { status: 401 });
  }

  if (!integrationMethodAllowed(rawKey, request.method)) {
    return NextResponse.json({ error: "Integration key does not allow this operation" }, { status: 403 });
  }

  if (credential.type !== expectedType) {
    return NextResponse.json({ error: "Integration key type mismatch" }, { status: 403 });
  }

  try {
    // Bot traffic must never consume the quota for bookings or lead requests.
    const rateLimit = await checkIntegrationRateLimit(
      traffic ? credential.id + ":" + traffic : credential.id
    );
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded" },
        { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSeconds) } }
      );
    }

    if (credential.type === "AFFILIATE" && credential.ownerUserId) {
      const dailyLimit = await checkAffiliateDailyRateLimit(
        credential.ownerUserId,
        credential.company.timezone
      );
      if (!dailyLimit.allowed) {
        return NextResponse.json(
          {
            error: `Daily affiliate API limit of ${AFFILIATE_DAILY_REQUEST_LIMIT} calls reached`,
            code: "AFFILIATE_DAILY_LIMIT_REACHED",
          },
          {
            status: 429,
            headers: {
              "Retry-After": String(dailyLimit.retryAfterSeconds),
              "X-RateLimit-Limit": String(AFFILIATE_DAILY_REQUEST_LIMIT),
            },
          }
        );
      }
    }
  } catch (error) {
    console.error("[security] integration rate-limit storage unavailable", {
      credentialId: credential.id,
      error,
    });
    return NextResponse.json(
      { error: "Integration protection is temporarily unavailable" },
      { status: 503 }
    );
  }

  await prisma.integrationCredential
    .update({
      where: { id: credential.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {});

  return {
    companyId: credential.companyId,
    credentialId: credential.id,
    type: credential.type,
    ownerUserId: credential.ownerUserId,
  };
}

export function isIntegrationContext(
  value: IntegrationContext | NextResponse
): value is IntegrationContext {
  return "companyId" in value;
}
