/**
 * Twilio Media Streams ↔ OpenAI Realtime bridge for AI receptionist.
 *
 * Env:
 *   PORT / SIDEBAND_PORT
 *   CRM_BASE_URL — e.g. https://crm.example.com
 *   OPENAI_API_KEY
 *   OPENAI_REALTIME_MODEL — optional, default gpt-realtime
 *
 * Audio: Twilio μ-law 8kHz ↔ OpenAI audio/pcmu (no resample).
 * Barge-in: caller speech cancels the assistant response and clears Twilio playout.
 */

import "dotenv/config";
import http from "http";
import { randomUUID } from "crypto";
import { priceInstruction } from "./price-response.js";
import { PilotTurns } from "./turns.js";
import { WebSocketServer, WebSocket } from "ws";

const SIDEBAND_MODE = process.env.SIDEBAND_MODE === "owner-assistant" ? "owner-assistant" : "receptionist";
const DEFAULT_PORT = SIDEBAND_MODE === "owner-assistant" ? 8080 : 8090;
const PORT = Number(process.env.PORT || process.env.SIDEBAND_PORT || DEFAULT_PORT);
const CRM_BASE_URL = (process.env.CRM_BASE_URL || "").replace(/\/$/, "");
const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const REALTIME_MODEL =
  process.env.OPENAI_REALTIME_MODEL || "gpt-realtime";
const API_PREFIX = SIDEBAND_MODE === "owner-assistant" ? "/api/ai/owner-assistant" : "/api/ai/receptionist";
const MAX_CONNECTIONS = Number(process.env.SIDEBAND_MAX_CONNECTIONS || 100);
const MAX_CONNECTIONS_PER_IP = Number(process.env.SIDEBAND_MAX_CONNECTIONS_PER_IP || 10);
const START_MESSAGE_TIMEOUT_MS = 5_000;
// A 20 ms audio frame arrives ~50 times/second. Budget media separately
// so a normal phone call never consumes the control-message allowance.
const MAX_MEDIA_PER_MINUTE = 6_000;
const MAX_CONTROL_PER_MINUTE = 1_200;
const connectionsByIp = new Map<string, number>();

type SessionBootstrap = {
  rehearsalGreeting?: string;
  receptionistCallId?: string;
  sessionId?: string;
  voice: string;
  maxCallMinutes: number;
  instructions: string;
  tools: Array<{
    type: "function";
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  }>;
  toolBearer: string;
  callSid: string;
  companyId: string;
};

function log(...args: unknown[]) {
  console.log(new Date().toISOString(), ...args);
}

function clampMaxMinutes(raw: unknown) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 12;
  if (n > 45 && n <= 3600) return Math.min(45, Math.max(5, Math.round(n / 60)));
  return Math.min(45, Math.max(5, Math.round(n)));
}

async function bootstrapSession(token: string): Promise<SessionBootstrap> {
  if (!CRM_BASE_URL) throw new Error("CRM_BASE_URL is required");
  const res = await fetch(`${CRM_BASE_URL}${API_PREFIX}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Session bootstrap failed");
  return data as SessionBootstrap;
}

async function callTool(
  bearer: string,
  tool: string,
  args: unknown
): Promise<unknown> {
  const res = await fetch(`${CRM_BASE_URL}${API_PREFIX}/tools`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ tool, arguments: args }),
  });
  return res.json();
}

async function appendTranscript(bearer: string, text: string) {
  await fetch(`${CRM_BASE_URL}${API_PREFIX}/transcript`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ transcriptAppend: text }),
  }).catch(() => undefined);
}

class CallBridge {
  private pilotTurns = new PilotTurns();
  private openai: WebSocket | null = null;
  private streamSid: string | null = null;
  private session: SessionBootstrap | null = null;
  private closed = false;
  private fatalOpenAi = false;
  /** Tracks assistant TTS so we can barge-in (cancel + clear Twilio queue). */
  private assistantSpeaking = false;
  private maxTimer: ReturnType<typeof setTimeout> | null = null;
  private speakEndTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFnArgs: Record<string, string> = {};
  private leavingForHandoff = false;

  constructor(private twilioWs: WebSocket) {}

  async startFromTwilioMessage(msg: Record<string, unknown>) {
    if (msg.event === "start") {
      const start = msg.start as {
        streamSid: string;
        customParameters?: Record<string, string>;
      };
      this.streamSid = start.streamSid;
      const token = start.customParameters?.token;
      if (!token) {
        log("Missing stream token");
        this.twilioWs.close();
        return;
      }
      try {
        this.session = await bootstrapSession(token);
        await this.openOpenAI();
        const maxMinutes = clampMaxMinutes(this.session.maxCallMinutes);
        const ms = maxMinutes * 60 * 1000;
        log("Max call timer armed", { maxMinutes, ms });
        this.maxTimer = setTimeout(() => void this.softTimeout(), ms);
        log("Session active", this.session.sessionId || this.session.receptionistCallId);
      } catch (err) {
        log("Bootstrap failed", err);
        await this.failSafely();
      }
      return;
    }

    if (msg.event === "media" && this.openai?.readyState === WebSocket.OPEN) {
      if (this.leavingForHandoff) return;
      const media = msg.media as { payload: string };
      // Always forward caller audio so they can interrupt the assistant.
      this.openai.send(
        JSON.stringify({
          type: "input_audio_buffer.append",
          audio: media.payload,
        })
      );
      return;
    }

    if (msg.event === "stop") {
      this.shutdown("COMPLETED");
    }
  }

  private async openOpenAI() {
    if (!OPENAI_API_KEY || !this.session) throw new Error("OpenAI not configured");

    const url = `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(REALTIME_MODEL)}`;
    this.openai = new WebSocket(url, {
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
      },
    });

    await new Promise<void>((resolve, reject) => {
      this.openai!.once("open", () => resolve());
      this.openai!.once("error", (err) => reject(err));
    });

    const voice = this.session.voice || "alloy";
    this.openai.send(
      JSON.stringify({
        type: "session.update",
        session: {
          type: "realtime",
          model: REALTIME_MODEL,
          instructions: this.session.instructions,
          output_modalities: ["audio"],
          audio: {
            input: {
              format: { type: "audio/pcmu" },
              turn_detection: {
                type: "server_vad",
                threshold: 0.6,
                prefix_padding_ms: 300,
                silence_duration_ms: 850,
                interrupt_response: true,
                create_response: !this.session.rehearsalGreeting,
              },
              transcription: { model: "whisper-1" },
            },
            output: {
              format: { type: "audio/pcmu" },
              voice,
            },
          },
          tools: this.session.tools,
          tool_choice: "auto",
        },
      })
    );

    this.openai.send(
      JSON.stringify({
        type: "response.create",
        response: {
          output_modalities: ["audio"],
          instructions:
            SIDEBAND_MODE === "receptionist" && this.session.rehearsalGreeting
              ? `Say only this greeting in English, exactly as written, then wait: ${this.session.rehearsalGreeting}`
              :
            "Greet the caller now in English with the required automation disclosure. Then stop and wait.",
        },
      })
    );

    this.openai.on("message", (raw) => {
      void this.onOpenAIMessage(raw.toString());
    });
    this.openai.on("error", (err) => {
      log("OpenAI socket error", err);
      this.fatalOpenAi = true;
      void this.failSafely();
    });
    this.openai.on("close", (code, reason) => {
      log("OpenAI socket closed", code, reason?.toString?.() || reason);
      if (!this.closed && !this.leavingForHandoff) {
        log("OpenAI closed; ending safely", { fatal: this.fatalOpenAi });
        void this.failSafely();
      }
    });
  }

  private clearTwilioAudio() {
    if (!this.streamSid) return;
    try {
      this.twilioWs.send(
        JSON.stringify({
          event: "clear",
          streamSid: this.streamSid,
        })
      );
    } catch {
      /* ignore */
    }
  }

  private bargeIn() {
    if (!this.assistantSpeaking || this.leavingForHandoff) return;
    log("Barge-in — caller interrupted assistant");
    this.assistantSpeaking = false;
    if (this.speakEndTimer) {
      clearTimeout(this.speakEndTimer);
      this.speakEndTimer = null;
    }
    this.clearTwilioAudio();
    if (this.openai?.readyState === WebSocket.OPEN) {
      try {
        this.openai.send(JSON.stringify({ type: "response.cancel" }));
      } catch {
        /* ignore */
      }
    }
  }

  private markAssistantSpeaking(speaking: boolean) {
    if (this.speakEndTimer) {
      clearTimeout(this.speakEndTimer);
      this.speakEndTimer = null;
    }
    if (speaking) {
      this.assistantSpeaking = true;
      return;
    }
    this.speakEndTimer = setTimeout(() => {
      this.assistantSpeaking = false;
      this.speakEndTimer = null;
    }, 150);
  }

  private async onOpenAIMessage(raw: string) {
    let event: Record<string, unknown>;
    try {
      event = JSON.parse(raw);
    } catch {
      return;
    }

    const type = String(event.type || "");

    if (type === "error") {
      const err = event.error as { code?: string; type?: string } | undefined;
      if (err?.code === "response_cancel_not_active") return;
      this.fatalOpenAi = true;
      log("OpenAI error event", { code: err?.code ?? "unknown", type: err?.type ?? "unknown" });
      void this.failSafely();
      return;
    }

    if (type === "session.updated" || type === "session.created") {
      log(type);
      return;
    }

    // Caller started talking — stop AI audio immediately.
    if (type === "input_audio_buffer.speech_started") {
      this.pilotTurns.started(String(event.item_id || ""));
      this.bargeIn();
      return;
    }

    if (type === "response.created" || type === "output_audio_buffer.started") {
      this.markAssistantSpeaking(true);
      return;
    }

    if (
      type === "response.done" ||
      type === "response.cancelled" ||
      type === "output_audio_buffer.stopped"
    ) {
      this.markAssistantSpeaking(false);
      return;
    }

    if (
      (type === "response.output_audio.delta" || type === "response.audio.delta") &&
      this.streamSid
    ) {
      this.markAssistantSpeaking(true);
      const delta = String(event.delta || "");
      this.twilioWs.send(
        JSON.stringify({
          event: "media",
          streamSid: this.streamSid,
          media: { payload: delta },
        })
      );
      return;
    }

    if (
      type === "conversation.item.input_audio_transcription.completed" ||
      type === "conversation.item.input_audio.transcription.completed"
    ) {
      const transcript = String(event.transcript || "");
      if (this.session?.rehearsalGreeting) {
        const id=String(event.item_id || "");
        if (!this.pilotTurns.accept(id,transcript)) return;
        const turn=this.pilotTurns.turn;
        // Persist the caller turn before allowing confirmation tools to run.
        await appendTranscript(this.session.toolBearer, `\nCaller: ${transcript}`);
        if(turn===this.pilotTurns.turn && this.openai?.readyState===WebSocket.OPEN) {
          this.openai.send(JSON.stringify({type:"response.create",response:{output_modalities:["audio"]}}));
        }
        return;
      }
      if (transcript && this.session) {
        await appendTranscript(this.session.toolBearer, `\nCaller: ${transcript}`);
      }
      return;
    }

    if (
      type === "response.output_audio_transcript.done" ||
      type === "response.audio_transcript.done"
    ) {
      const transcript = String(event.transcript || "");
      if (transcript && this.session) {
        await appendTranscript(this.session.toolBearer, `\n${SIDEBAND_MODE === "owner-assistant" ? "Assistant" : "Receptionist"}: ${transcript}`);
      }
      return;
    }

    if (type === "response.function_call_arguments.delta") {
      const callId = String(event.call_id || "");
      this.pendingFnArgs[callId] =
        (this.pendingFnArgs[callId] || "") + String(event.delta || "");
      return;
    }

    if (type === "response.function_call_arguments.done") {
      const callId = String(event.call_id || "");
      const name = String(event.name || "");
      const argText = String(event.arguments || this.pendingFnArgs[callId] || "{}");
      delete this.pendingFnArgs[callId];
      await this.handleToolCall(callId, name, argText);
    }
  }

  private async handleToolCall(callId: string, name: string, argText: string) {
    if (!this.session || !this.openai) return;
    const turn=this.pilotTurns.turn;
    let args: unknown = {};
    try {
      args = JSON.parse(argText || "{}");
    } catch {
      args = {};
    }
    if (args && typeof args === "object" && !("idempotencyKey" in (args as object))) {
      (args as Record<string, unknown>).idempotencyKey = randomUUID();
    }

    log("Tool call", name);
    let result: unknown;
    try {
      result = await callTool(this.session.toolBearer, name, args);
    } catch (err) {
      log("Tool HTTP failed", name, err);
      result = { ok: false, error: "Tool request failed", code: "TOOL_HTTP" };
    }

    if (this.openai.readyState !== WebSocket.OPEN) return;

    this.openai.send(
      JSON.stringify({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: callId,
          output: JSON.stringify(result),
        },
      })
    );

    const handoff = name === "transfer_to_human" || name === "fallback_voicemail";
    const ok = Boolean((result as { ok?: boolean } | null)?.ok);

    if (handoff && ok) {
      this.leavingForHandoff = true;
      this.assistantSpeaking = false;
      setTimeout(() => {
        this.shutdown(name === "transfer_to_human" ? "TRANSFERRED" : "VOICEMAIL");
      }, 750);
      return;
    }

    if(this.session.rehearsalGreeting && turn!==this.pilotTurns.turn)return;
    // Per-response instructions take priority over the general session prompt.
    // Never ask the model to fill in missing prices after a failed lookup.
    const wording=(result as {data?:{wording?:string}}|null)?.data?.wording;
    const pilotInstruction = name === "website_estimate"
      ? priceInstruction(result)
      : name==="find_windows" && this.session.rehearsalGreeting && ok && wording
        ? `Say exactly this, then stop and wait. No additional words: ${wording}`
      : name === "check_area" && this.session.rehearsalGreeting
        ? "Answer the coverage question briefly. Remember the city. Never ask ZIP. Ask what they need only if unknown, then stop. No service menu."
        : this.session.rehearsalGreeting ? "One short sentence, at most one question, then stop. Use the tool result. Never ask ZIP or assume an answer. No filler." : undefined;
    this.openai.send(
      JSON.stringify({
        type: "response.create",
        response: {
          output_modalities: ["audio"],
          instructions: pilotInstruction ?? (handoff
            ? "Briefly apologize that transfer failed and offer voicemail or to try again."
            : "Continue the conversation. If you just asked a question, stop and wait for the caller."),
        },
      })
    );
  }

  private async softTimeout() {
    if (this.closed || !this.session) return;
    log("Soft timeout — max call duration reached");
    if (SIDEBAND_MODE === "owner-assistant") {
      this.shutdown("COMPLETED");
      return;
    }
    try {
      const result = (await callTool(this.session.toolBearer, "transfer_to_human", {
        reason: "max_duration",
      })) as { ok?: boolean };
      if (!result?.ok) await this.failSafely();
      else {
        this.leavingForHandoff = true;
        setTimeout(() => this.shutdown("TRANSFERRED"), 750);
      }
    } catch {
      await this.failSafely();
    }
  }

  private async failSafely() {
    if (this.leavingForHandoff) return;
    if (!this.session) {
      this.twilioWs.close();
      return;
    }
    if (SIDEBAND_MODE === "owner-assistant") {
      this.shutdown("FAILED");
      return;
    }
    try {
      await callTool(this.session.toolBearer, "fallback_voicemail", {
        reason: "sideband_failure",
      });
      this.leavingForHandoff = true;
    } catch (err) {
      log("Voicemail fallback failed", err);
    }
    this.shutdown("VOICEMAIL");
  }

  private shutdown(status: string) {
    if (this.closed) return;
    this.closed = true;
    if (this.maxTimer) clearTimeout(this.maxTimer);
    if (this.speakEndTimer) clearTimeout(this.speakEndTimer);
    if (this.session) {
      void fetch(`${CRM_BASE_URL}${API_PREFIX}/transcript`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.session.toolBearer}`,
        },
        body: JSON.stringify({ status }),
      }).catch(() => undefined);
    }
    try {
      this.openai?.close();
    } catch {
      /* ignore */
    }
    try {
      this.twilioWs.close();
    } catch {
      /* ignore */
    }
  }
}

const server = http.createServer((_req, res) => {
  const issues = [
    ...(!CRM_BASE_URL ? ["CRM_BASE_URL is unset"] : []),
    ...(!OPENAI_API_KEY ? ["OPENAI_API_KEY is unset"] : []),
  ];
  res.writeHead(issues.length ? 503 : 200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({
    ok: issues.length === 0,
    service: `${SIDEBAND_MODE}-sideband`,
    mode: SIDEBAND_MODE,
    separateMediaBudget: true,
    verifiedPriceResponses: true,
    waitForCaller: true,
    port: PORT,
    issues,
  }));
});

const wss = new WebSocketServer({
  server,
  path: "/twilio/media",
  maxPayload: 64 * 1024,
  perMessageDeflate: false,
});

wss.on("connection", (ws, request) => {
  const remoteIp = request.socket.remoteAddress || "unknown";
  const existingForIp = connectionsByIp.get(remoteIp) ?? 0;
  if (wss.clients.size > MAX_CONNECTIONS || existingForIp >= MAX_CONNECTIONS_PER_IP) {
    log("Connection limit reached", { remoteIp });
    ws.close(1013, "Try again later");
    return;
  }
  connectionsByIp.set(remoteIp, existingForIp + 1);

  log("Twilio stream connected");
  const bridge = new CallBridge(ws);
  let started = false;
  let mediaCount = 0;
  let controlCount = 0;
  let windowStartedAt = Date.now();
  let invalidMessages = 0;
  const startTimer = setTimeout(() => {
    if (!started) ws.close(1008, "Missing authenticated start message");
  }, START_MESSAGE_TIMEOUT_MS);

  ws.on("message", (data) => {
    const now = Date.now();
    if (now - windowStartedAt >= 60_000) {
      windowStartedAt = now;
      mediaCount = 0;
      controlCount = 0;
    }
    try {
      const msg = JSON.parse(data.toString()) as Record<string, unknown>;
      const exceeded = msg.event === "media"
        ? ++mediaCount > MAX_MEDIA_PER_MINUTE
        : ++controlCount > MAX_CONTROL_PER_MINUTE;
      if (exceeded) {
        ws.close(1008, "Message rate exceeded");
        return;
      }
      if (msg.event === "start") {
        started = true;
        clearTimeout(startTimer);
      }
      void bridge.startFromTwilioMessage(msg);
    } catch (err) {
      invalidMessages += 1;
      log("Bad Twilio message", { invalidMessages });
      if (invalidMessages >= 3) ws.close(1008, "Invalid messages");
    }
  });
  ws.on("close", () => {
    clearTimeout(startTimer);
    const remaining = Math.max(0, (connectionsByIp.get(remoteIp) ?? 1) - 1);
    if (remaining) connectionsByIp.set(remoteIp, remaining);
    else connectionsByIp.delete(remoteIp);
    log("Twilio stream closed");
  });
});

server.listen(PORT, () => {
  log(`${SIDEBAND_MODE} sideband listening on :${PORT} (WSS path /twilio/media)`);
  if (!CRM_BASE_URL) log("WARNING: CRM_BASE_URL unset");
  if (process.env.NODE_ENV === "production" && CRM_BASE_URL && !CRM_BASE_URL.startsWith("https://")) {
    log("WARNING: CRM_BASE_URL must use HTTPS in production");
  }
  if (!OPENAI_API_KEY) log("WARNING: OPENAI_API_KEY unset");
});
