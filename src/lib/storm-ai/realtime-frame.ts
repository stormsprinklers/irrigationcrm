import { chatCutoff } from "@/lib/storm-ai/retention";
import type { SessionUser } from "@/lib/api-auth";
import { uploadPrivateBlob } from "@/lib/blob/storage";
import { prisma } from "@/lib/prisma";
import type { StormAiStoredAttachment } from "./attachments";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

function parseDataUrl(dataUrl: string): { mimeType: string; buffer: Buffer } | null {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1]!.toLowerCase();
  if (!ALLOWED.has(mimeType)) return null;
  try {
    const buffer = Buffer.from(match[2]!, "base64");
    if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) return null;
    return { mimeType, buffer };
  } catch {
    return null;
  }
}

export async function storeStormAiRealtimeFrame(opts: {
  user: SessionUser;
  conversationId: string;
  dataUrl: string;
  visitId?: string | null;
  fileName?: string;
}) {
  const conversation = await prisma.stormAiConversation.findFirst({
    where: {
      id: opts.conversationId, updatedAt: { gte: chatCutoff() },
      userId: opts.user.id,
      companyId: opts.user.companyId,
    },
    select: { id: true },
  });
  if (!conversation) {
    return { error: "Conversation not found" as const, status: 404 as const };
  }

  const parsed = parseDataUrl(opts.dataUrl);
  if (!parsed) {
    return {
      error: "Invalid image (use JPEG/PNG/WebP under 8MB)" as const,
      status: 400 as const,
    };
  }

  const ext =
    parsed.mimeType === "image/png" ? "png" : parsed.mimeType === "image/webp" ? "webp" : "jpg";
  const fileName = (opts.fileName || `storm-ai-frame-${Date.now()}.${ext}`).replace(
    /[^a-zA-Z0-9._-]/g,
    "_"
  );

  // A camera question never authorizes a write to a customer job.
  const chatBlob = await uploadPrivateBlob(
    `storm-ai/${opts.user.companyId}/${opts.conversationId}/${Date.now()}-${fileName}`,
    parsed.buffer,
    { contentType: parsed.mimeType }
  );
  const pathname =
    "pathname" in chatBlob && typeof chatBlob.pathname === "string"
      ? chatBlob.pathname
      : chatBlob.url.replace(/^https?:\/\/[^/]+\//, "");

  const stored: StormAiStoredAttachment = {
    blobUrl: chatBlob.url,
    pathname,
    fileName,
    mimeType: parsed.mimeType,
    kind: "image",
  };

  await prisma.stormAiMessage.create({
    data: {
      conversationId: opts.conversationId,
      userId: opts.user.id,
      role: "user",
      content: "[Camera frame saved in this chat only]",
      attachmentsJson: [stored] as never,
    },
  });

  await prisma.stormAiConversation.update({ where: { id: opts.conversationId }, data: { updatedAt: new Date() } });

  return {
    ok: true as const,
    visitId: null,
    visitAttachment: null,
    savedToJob: false,
  };
}
