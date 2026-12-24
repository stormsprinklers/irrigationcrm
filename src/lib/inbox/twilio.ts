import { smsDestination, submitUnlessSuppressed, permanentSmsCode } from "./sms-policy";
import { isMarketingPhoneSuppressed, suppressMarketingPhone } from "@/lib/marketing/opt-out";
import { iosVoicePushCredentialSid } from "@/lib/voice/push-credential";
import twilio from "twilio";
import type { NextRequest } from "next/server";
import { getAppBaseUrl } from "@/lib/app-url";
import {
  assertEnvironmentRecipientAllowed,
  assertOutboundCommsEnabled,
} from "@/lib/communications/outbound-guard";
import { prisma } from "@/lib/prisma";
import { prefixOutboundSmsWithCompanyName } from "@/lib/inbox/sms-company-prefix";
import { getSharedMessagingServiceSid, ensureCompanyFromNumberOnA2p } from "@/lib/twilio/a2p";

function firstHeaderValue(value: string | null) {
  if (!value) return null;
  return value.split(",")[0]?.trim() || null;
}

export function getTwilioWebhookUrl(request: NextRequest) {
  const forwardedProto = firstHeaderValue(request.headers.get("x-forwarded-proto"));
  const forwardedHost = firstHeaderValue(request.headers.get("x-forwarded-host"));
  const host =
    forwardedHost ?? request.headers.get("host") ?? request.nextUrl.host;
  const proto =
    forwardedProto ??
    (request.nextUrl.protocol ? request.nextUrl.protocol.replace(":", "") : "https");
  return `${proto}://${host}${request.nextUrl.pathname}${request.nextUrl.search}`;
}

/** Twilio signs the exact public URL; try common proxy / env variants. */
export function getTwilioWebhookUrlCandidates(request: NextRequest) {
  const path = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  const candidates = new Set<string>();

  candidates.add(getTwilioWebhookUrl(request));
  candidates.add(request.url);

  const configuredBase = getAppBaseUrl();
  if (configuredBase) {
    candidates.add(`${configuredBase}${path}`);
  }

  const host = firstHeaderValue(request.headers.get("x-forwarded-host")) ?? request.headers.get("host");
  if (host) {
    candidates.add(`https://${host}${path}`);
    candidates.add(`http://${host}${path}`);
  }

  return [...candidates].filter(Boolean);
}

export function isValidTwilioWebhookRequest(
  request: NextRequest,
  params: Record<string, string>
) {
  const signature = request.headers.get("x-twilio-signature") ?? "";
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) return false;

  return getTwilioWebhookUrlCandidates(request).some((url) =>
    twilio.validateRequest(authToken, signature, url, params)
  );
}

export function getTwilioClient() {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) {
    throw new Error("Twilio credentials not configured");
  }
  return twilio(accountSid, authToken);
}

export function validateTwilioSignature(
  signature: string,
  url: string,
  params: Record<string, string>
) {
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) return false;
  return twilio.validateRequest(authToken, signature, url, params);
}

export function getTwilioVoiceToken(
  identity: string,
  options: { platform?: "web" | "ios" | "android" } = {}
) {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const apiKey = process.env.TWILIO_API_KEY;
  const apiSecret = process.env.TWILIO_API_SECRET;
  const twimlAppSid = process.env.TWILIO_TWIML_APP_SID;

  if (!accountSid || !apiKey || !apiSecret || !twimlAppSid) {
    throw new Error("Twilio Voice SDK credentials not configured");
  }

  const AccessToken = twilio.jwt.AccessToken;
  const VoiceGrant = AccessToken.VoiceGrant;

  const token = new AccessToken(accountSid, apiKey, apiSecret, {
    identity,
    ttl: 3600,
  });

  // iOS incoming calls require a Push Credential (APNs VoIP cert) so Twilio can
  // wake the app via PushKit. Android uses an FCM push credential.
  const pushCredentialSid =
    options.platform === "android"
      ? process.env.TWILIO_ANDROID_PUSH_CREDENTIAL_SID?.trim()
      : options.platform === "ios"
        ? iosVoicePushCredentialSid()
        : undefined;

  token.addGrant(
    new VoiceGrant({
      outgoingApplicationSid: twimlAppSid,
      incomingAllow: true,
      ...(pushCredentialSid ? { pushCredentialSid } : {}),
    })
  );

  return token.toJwt();
}

export async function sendSms(params: {
  /** Company placing the message — required so the outbound-comms freeze can be enforced. */
  companyId: string;
  from: string;
  to: string;
  body: string;
  statusCallback?: string;
  mediaUrl?: string[];
  /** Skip the outbound-comms freeze (admin diagnostics only). */
  bypassCommsFreeze?: boolean;
  /** Reserved for private system flows whose own identity prefix is intentional. */
  skipCompanyPrefix?: boolean;
}) {
  const to = smsDestination(params.to, params.from);
  assertEnvironmentRecipientAllowed("sms", to);
  if (!params.bypassCommsFreeze) {
    await assertOutboundCommsEnabled(params.companyId, "sms");
  }
  const company = params.skipCompanyPrefix
    ? null
    : await prisma.company.findUnique({
        where: { id: params.companyId },
        select: { name: true },
      });
  const body = params.skipCompanyPrefix
    ? params.body
    : prefixOutboundSmsWithCompanyName(company?.name ?? "", params.body);
  const client = getTwilioClient();
  const messagingServiceSid = await getSharedMessagingServiceSid();
  // Prefer Messaging Service when configured (US A2P / 10DLC). Keep From so the
  // brand number is used; that number must be on the shared Messaging Service.
  if (messagingServiceSid) {
    const ensure = await ensureCompanyFromNumberOnA2p(params.companyId, params.from);
    if (!ensure.ok) {
      throw new Error(
        `${ensure.error} Open Settings → Phone numbers → A2P campaign and attach numbers for this company.`
      );
    }
  }
  return submitUnlessSuppressed(
    () => isMarketingPhoneSuppressed(params.companyId, to),
    () => suppressMarketingPhone(params.companyId, to),
    () => client.messages.create({
        to,
        body: body || undefined,
        mediaUrl: params.mediaUrl?.length ? params.mediaUrl : undefined,
        statusCallback: params.statusCallback,
        ...(messagingServiceSid
          ? { messagingServiceSid, from: params.from }
          : { from: params.from }),
    }),
  ).catch((error: unknown) => {
    const code = permanentSmsCode(error);
    console.error("SMS submission blocked or rejected", { companyId: params.companyId, code });
    throw error;
  });
}

export async function initiateOutboundCall(params: {
  /** Company placing the call — required so the outbound-comms freeze can be enforced. */
  companyId: string;
  from: string;
  to: string;
  url: string;
  statusCallback: string;
  record?: boolean;
  /** Skip the outbound-comms freeze (admin diagnostics only). */
  bypassCommsFreeze?: boolean;
}) {
  assertEnvironmentRecipientAllowed("call", params.to);
  if (!params.bypassCommsFreeze) {
    await assertOutboundCommsEnabled(params.companyId, "call");
  }
  const client = getTwilioClient();
  return client.calls.create({
    from: params.from,
    to: params.to,
    url: params.url,
    statusCallback: params.statusCallback,
    statusCallbackEvent: ["initiated", "ringing", "answered", "completed"],
    record: params.record ?? true,
    recordingStatusCallback: `${process.env.NEXT_PUBLIC_APP_URL}/api/twilio/voice/recording`,
  });
}
