import { del, list } from "@vercel/blob";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export function chatCutoff(now = new Date()) {
  return new Date(now.getTime() - 14 * 86_400_000);
}

// Chat upload names include the original upload time. Reject expired paths even
// between cleanup runs, including attempts to reuse them in another chat.
export function currentChatImage(path: string, cutoff = chatCutoff()) {
  const match = /^storm-ai\/[^/]+\/[^/]+\/(\d{13})-[^/]+$/.exec(path);
  return !!match && Number(match[1]) >= cutoff.getTime();
}

export async function expireChatRows(cutoff: Date) {
  const expired = { lt: cutoff };
  return prisma.$transaction(async (tx) => {
    const messages = await tx.stormAiMessage.deleteMany({ where: { createdAt: expired } });
    // Preserve audit counts, token usage and outcomes without keeping prompts,
    // tool arguments, errors or response excerpts. MCP entries are operation names.
    const audits = await tx.stormAiAuditLog.updateMany({
      where: {
        createdAt: expired,
        AND: [
          { OR: [{ model: null }, { model: { not: "storm-mcp" } }] },
          { OR: [{ question: { not: "[expired]" } }, { responsePreview: { not: null } },
            { toolsJson: { not: Prisma.DbNull } }, { error: { not: null } }] },
        ],
      },
      data: { question: "[expired]", responsePreview: null, toolsJson: Prisma.DbNull, error: null },
    });
    const sessions = await tx.techAssistSession.deleteMany({ where: { updatedAt: expired } });
    // An active troubleshooting session can span the cutoff. Trim only older answers.
    await tx.$executeRaw`
      UPDATE "TechAssistSession" AS s SET "history" = COALESCE((
        SELECT jsonb_agg(entry ORDER BY ord)
        FROM jsonb_array_elements(s."history") WITH ORDINALITY AS items(entry, ord)
        WHERE entry->>'at' >= ${cutoff.toISOString()}
      ), '[]'::jsonb)
      WHERE s."createdAt" < ${cutoff} AND jsonb_typeof(s."history") = 'array'
        AND COALESCE(s."history"->0->>'at', '') < ${cutoff.toISOString()}
        AND s."history" <> '[]'::jsonb
    `;
    // Never cascade-delete newer messages or sessions in a continued thread.
    const threads = await tx.stormAiConversation.deleteMany({
      where: { updatedAt: expired, messages: { none: {} }, techAssistSessions: { none: {} } },
    });
    // Titles are copied from the first question. Avoid advancing updatedAt.
    const titles = await tx.$executeRaw`
      UPDATE "StormAiConversation" SET "title" = NULL
      WHERE "createdAt" < ${cutoff} AND "title" IS NOT NULL
    `;
    return { messages: messages.count, threads: threads.count, sessions: sessions.count, audits: audits.count, titles };
  }, { timeout: 60_000 });
}

// Scan only Storm AI uploads, including orphaned uploads. Never take deletion
// targets from user-supplied attachment metadata or shared parts/visit records.
interface ChatStorage {
  list(options: { prefix: string; cursor?: string; limit: number }): Promise<{
    blobs: { pathname: string; uploadedAt: Date; url: string }[];
    cursor?: string;
  }>;
  del(urls: string[]): Promise<unknown>;
}

export async function expireChatUploads(cutoff: Date, storage: ChatStorage = { list, del }) {
  let cursor: string | undefined;
  let removed = 0;
  do {
    const page = await storage.list({ prefix: "storm-ai/", cursor, limit: 1000 });
    const urls = page.blobs.filter(blob =>
      /^storm-ai\/[^/]+\/[^/]+\/\d{13}-[^/]+$/.test(blob.pathname) && blob.uploadedAt < cutoff
    ).map(blob => blob.url);
    if (urls.length) await storage.del(urls);
    removed += urls.length;
    cursor = page.cursor;
  } while (cursor);
  return removed;
}
