import { absolutePublicBlobUrl } from "@/lib/blob/urls";
import { NextResponse } from "next/server";
import { EmployeeStatus } from "@prisma/client";
import {
  requireSessionUser,
  unauthorizedResponse,
} from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

type SwitchableAccount = {
  userId: string;
  name: string;
  email: string;
  role: string;
  companyId: string;
  companyName: string;
  companyLogoUrl: string | null;
  source: "same-email" | "linked";
};

async function listSwitchableAccounts(
  userId: string,
  email: string,
  companyId: string
): Promise<SwitchableAccount[]> {
  const current = await prisma.user.findUnique({ where: { id: userId }, select: { appleDemoAccount: true } });
  if (!current || current.appleDemoAccount) return [];
  const byId = new Map<string, SwitchableAccount>();

  const sameEmail = await prisma.user.findMany({
    where: {
      email: email.toLowerCase(),
      status: EmployeeStatus.ACTIVE,
      systemKind: null,
      appleDemoAccount: false,
      NOT: { id: userId },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      company: { select: { id: true, name: true, brandLogoUrl: true, emailLogoUrl: true } },
    },
  });

  for (const u of sameEmail) {
    byId.set(u.id, {
      userId: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      companyId: u.company.id,
      companyName: u.company.name,
      companyLogoUrl: absolutePublicBlobUrl(u.company.brandLogoUrl || u.company.emailLogoUrl) ?? null,
      source: "same-email",
    });
  }

  const links = await prisma.userAccountLink.findMany({
    where: { userId },
    include: {
      linkedUser: {
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          status: true,
          appleDemoAccount: true,
          company: { select: { id: true, name: true, brandLogoUrl: true, emailLogoUrl: true } },
        },
      },
    },
  });

  for (const l of links) {
    if (l.linkedUser.status !== EmployeeStatus.ACTIVE || l.linkedUser.appleDemoAccount) continue;
    if (l.linkedUser.company.id === companyId) continue;
    if (byId.has(l.linkedUser.id)) continue;
    byId.set(l.linkedUser.id, {
      userId: l.linkedUser.id,
      name: l.linkedUser.name,
      email: l.linkedUser.email,
      role: l.linkedUser.role,
      companyId: l.linkedUser.company.id,
      companyName: l.linkedUser.company.name,
      companyLogoUrl: absolutePublicBlobUrl(l.linkedUser.company.brandLogoUrl || l.linkedUser.company.emailLogoUrl) ?? null,
      source: "linked",
    });
  }

  return Array.from(byId.values()).sort((a, b) =>
    a.companyName.localeCompare(b.companyName)
  );
}

export async function GET() {
  try {
    const user = await requireSessionUser();
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        photoUrl: true,
        company: { select: { id: true, name: true, brandLogoUrl: true, emailLogoUrl: true } },
      },
    });
    if (!current) return unauthorizedResponse();

    const switchable = await listSwitchableAccounts(
      current.id,
      current.email,
      current.company.id
    );

    return NextResponse.json({
      current: {
        userId: current.id,
        name: current.name,
        email: current.email,
        role: current.role,
        photoUrl: current.photoUrl,
        companyId: current.company.id,
        companyName: current.company.name,
        companyLogoUrl: absolutePublicBlobUrl(current.company.brandLogoUrl || current.company.emailLogoUrl) ?? null,
        source: "same-email" as const,
      },
      switchable,
      /** @deprecated use switchable */
      linked: switchable,
    });
  } catch {
    return unauthorizedResponse();
  }
}

/** New links require verified ownership of both accounts. */
export async function POST() {
  return NextResponse.json({ error: "Account linking is disabled." }, { status: 403 });
}
