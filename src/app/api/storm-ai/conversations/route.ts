import { chatCutoff } from "@/lib/storm-ai/retention";
import { stormAiEnabled } from "@/lib/storm-ai/server-access";
import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { prisma } from "@/lib/prisma";

export async function GET() {
  try {
    const user = await requireSessionUser();
    if (!(await stormAiEnabled(user))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const cutoff = chatCutoff();
    const conversations = await prisma.stormAiConversation.findMany({
      where: { updatedAt: { gte: cutoff }, userId: user.id, companyId: user.companyId },
      orderBy: { updatedAt: "desc" },
      take: 100,
      select: { id: true, title: true, createdAt: true, updatedAt: true },
    });
    return NextResponse.json({
      conversations: conversations.map(row => row.createdAt < cutoff ? { ...row, title: null } : row),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return unauthorizedResponse();
  }
}

export async function POST() {
  try {
    const user = await requireSessionUser();
    if (!(await stormAiEnabled(user))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const conversation = await prisma.stormAiConversation.create({
      data: {
        userId: user.id,
        companyId: user.companyId,
        title: null,
      },
      select: { id: true, title: true, createdAt: true, updatedAt: true },
    });
    return NextResponse.json({ conversation });
  } catch {
    return unauthorizedResponse();
  }
}
