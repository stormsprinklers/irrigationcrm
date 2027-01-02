import { chatCutoff } from "@/lib/storm-ai/retention";
import { stormAiEnabled } from "@/lib/storm-ai/server-access";
import { NextResponse } from "next/server";
import { requireSessionUser, unauthorizedResponse } from "@/lib/api-auth";
import { serializeAttachments } from "@/lib/storm-ai/attachments";
import { parsePartsCardFromAttachments } from "@/lib/storm-ai/parts-card";
import { prisma } from "@/lib/prisma";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  try {
    const user = await requireSessionUser();
    if (!(await stormAiEnabled(user))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    const { id } = await params;
    const cutoff = chatCutoff();
    const conversation = await prisma.stormAiConversation.findFirst({
      where: { id, updatedAt: { gte: cutoff }, userId: user.id, companyId: user.companyId },
      include: {
        messages: {
          where: { createdAt: { gte: cutoff }, role: { in: ["user", "assistant"] } },
          orderBy: [{createdAt:"desc"},{id:"desc"}], take: 250,
        },
      },
    });
    if (!conversation) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.json({
      conversation: {
        id: conversation.id,
        title: conversation.createdAt < cutoff ? null : conversation.title,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
        messages: conversation.messages.reverse().map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          createdAt: m.createdAt.toISOString(),
          attachments: serializeAttachments(m.attachmentsJson),
          partsCard: parsePartsCardFromAttachments(m.attachmentsJson),
        })),
      },
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return unauthorizedResponse();
  }
}
