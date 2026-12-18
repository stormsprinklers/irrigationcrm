import { IntegrationType } from "@prisma/client";
import { NextResponse } from "next/server";
import { authenticateIntegration, isIntegrationContext } from "@/lib/integrations/auth";
import { prisma } from "@/lib/prisma";
import { agents } from "@/lib/marketing/technical-seo";

export async function POST(request: Request) {
  const auth = await authenticateIntegration(request, IntegrationType.WEBSITE, "crawler");
  if (!isIntegrationContext(auth)) return auth;
  const bot = (await request.json().catch(() => null))?.bot;
  if (!agents.some(name => name.toLowerCase() === bot)) {
    return NextResponse.json({ error: "Unknown crawler" }, { status: 400 });
  }
  await prisma.$executeRaw`
    INSERT INTO "SeoCrawlerDaily" ("companyId", "bot") VALUES (${auth.companyId}, ${bot})
    ON CONFLICT ("companyId", "day", "bot") DO UPDATE SET "hits" = "SeoCrawlerDaily"."hits" + 1`;
  return NextResponse.json({ ok: true });
}
