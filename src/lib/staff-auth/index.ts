import { writeSecurityAuditEvent } from "@/lib/security/audit";
import { createHash, randomInt, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { SignJWT, jwtVerify } from "jose";
import type { AuthMfaPurpose, User } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getAuthSecret } from "@/lib/auth-secret";
import { sendSms } from "@/lib/inbox/twilio";
import { normalizePhone } from "@/lib/inbox/phone";
import { getDefaultFromEmail, isEmailConfigured, sendEmail } from "@/lib/inbox/email";
import { getAppBaseUrl } from "@/lib/app-url";
import { buildResetPasswordPath } from "@/lib/staff-auth/return-to";
import { getCompanyCallerId } from "@/lib/voice/company-phone";

const MFA_TTL_MS = 10 * 60 * 1000;
const MFA_MAX_ATTEMPTS = 5;
const RESET_TTL_MS = 15 * 60 * 1000;
const SETUP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TICKET_TTL = "3m";

export type StaffAuthUser = Pick<
  User,
  | "id"
  | "email"
  | "name"
  | "companyId"
  | "role"
  | "status"
  | "passwordHash"
  | "phone"
  | "lmsUserId"
  | "appleDemoAccount"
>;

function hashOpaque(value: string) {
  return createHash("sha256")
    .update(`${getAuthSecret()}:${value}`)
    .digest("hex");
}

function maskPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "***";
  return `•••-•••-${digits.slice(-4)}`;
}

function maskEmail(email: string) {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at < 1) return "***";
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

export type MfaChannel = "SMS" | "EMAIL";

export function parseMfaChannel(raw: unknown): MfaChannel | undefined {
  const value = String(raw ?? "").trim().toUpperCase();
  if (value === "EMAIL") return "EMAIL";
  if (value === "SMS") return "SMS";
  return undefined;
}

function mfaOtpCopy(purpose: AuthMfaPurpose) {
  if (purpose === "EXPENSE_CARD_ADMIN") {
    return {
      sms: (code: string) =>
        `Storm Sprinklers expense card verification code: ${code}. Expires in 10 minutes.`,
      subject: "Storm Sprinklers expense card code",
      label: "expense card verification",
    };
  }
  if (purpose === "PHONE_NUMBER_RELEASE") {
    return {
      sms: (code: string) =>
        `Storm Sprinklers phone number release code: ${code}. Expires in 10 minutes.`,
      subject: "Storm Sprinklers phone number release code",
      label: "phone number release",
    };
  }
  if (purpose === "PHONE_ASSIGNMENT_UNLOCK") {
    return {
      sms: (code: string) =>
        `Storm Sprinklers phone assignment unlock code: ${code}. Expires in 10 minutes.`,
      subject: "Storm Sprinklers phone assignment unlock code",
      label: "phone assignment unlock",
    };
  }
  if (purpose === "ACCOUNT_PASSWORD") {
    return {
      sms: (code: string) =>
        `Storm Sprinklers password change code: ${code}. Expires in 10 minutes.`,
      subject: "Storm Sprinklers password change code",
      label: "password change",
    };
  }
  return {
    sms: (code: string) => `Storm Sprinklers login code: ${code}. Expires in 10 minutes.`,
    subject: "Storm Sprinklers login code",
    label: "login",
  };
}

/** Normalize employee phone to E.164 (US +1), same as inbox SMS. */
export function normalizeStaffPhone(phone: string | null | undefined): string | null {
  if (!phone?.trim()) return null;
  const normalized = normalizePhone(phone.trim());
  const digits = normalized.replace(/\D/g, "");
  if (digits.length < 10) return null;
  return normalized.startsWith("+") ? normalized : `+${digits}`;
}

async function resolveSmsFromNumber(companyId: string): Promise<string | null> {
  // Prefer the same numbers the inbox/voice stack already uses successfully.
  // (Do not prefer TWILIO_PHONE_NUMBER first — a stale env value breaks MFA
  // while inbox SMS still works via company.twilioPhone.)
  const companyNumber = await getCompanyCallerId(companyId);
  if (companyNumber) return companyNumber;
  const env = process.env.TWILIO_PHONE_NUMBER?.trim();
  return env ? normalizePhone(env) : null;
}

function twilioSendErrorMessage(err: unknown): string {
  if (!err || typeof err !== "object") {
    return "Failed to send verification text. Try again or contact an admin.";
  }
  const twilioErr = err as { code?: number | string; message?: string };
  const code = twilioErr.code != null ? String(twilioErr.code) : "";
  const detail = twilioErr.message?.trim();

  if (code === "20003" || code === "20001") {
    return "Twilio credentials are invalid. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.";
  }
  if (code === "21211" || code === "21401") {
    return "Your employee phone number is invalid. Ask an admin to update it in your profile.";
  }
  if (code === "21608" || code === "21610") {
    return "This phone cannot receive SMS from Twilio yet (trial or blocked). Verify the number in Twilio Console or use a production Twilio account.";
  }
  if (code === "21606" || code === "21612") {
    return "The company Twilio number cannot send SMS. Check Phone numbers / Messaging in Twilio.";
  }
  if (
    detail?.toLowerCase().includes("credential") ||
    detail?.toLowerCase().includes("authenticate")
  ) {
    return "Twilio credentials are not configured correctly.";
  }
  if (detail) {
    return `Failed to send verification text (${code || "error"}): ${detail}`;
  }
  return "Failed to send verification text. Try again or contact an admin.";
}

const STAFF_AUTH_SELECT = {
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
} as const;

/** All active staff rows sharing an email (one per company). */
export async function findActiveStaffAccountsByEmail(
  email: string
): Promise<StaffAuthUser[]> {
  const normalized = email.toLowerCase().trim();
  const users = await prisma.user.findMany({
    where: {
      email: normalized,
      status: "ACTIVE",
      passwordHash: { not: null },
      systemKind: null,
    },
    select: STAFF_AUTH_SELECT,
    orderBy: { createdAt: "asc" },
  });
  return users;
}

export async function findActiveStaffByEmail(
  email: string,
  companyId?: string | null
): Promise<StaffAuthUser | null> {
  const normalized = email.toLowerCase().trim();
  if (companyId) {
    const user = await prisma.user.findFirst({
      where: {
        email: normalized,
        companyId,
        status: "ACTIVE",
        passwordHash: { not: null },
        systemKind: null,
      },
      select: STAFF_AUTH_SELECT,
    });
    return user;
  }

  const users = await findActiveStaffAccountsByEmail(normalized);
  return users[0] ?? null;
}

export async function findActiveStaffById(id: string): Promise<StaffAuthUser | null> {
  const user = await prisma.user.findFirst({
    where: { id, status: "ACTIVE", passwordHash: { not: null }, systemKind: null },
    select: STAFF_AUTH_SELECT,
  });
  return user;
}

export async function getStaffAuthUserForSession(params: {
  id: string;
  companyId: string;
}): Promise<StaffAuthUser | null> {
  return prisma.user.findFirst({
    where: {
      id: params.id,
      companyId: params.companyId,
      status: "ACTIVE",
      systemKind: null,
    },
    select: STAFF_AUTH_SELECT,
  });
}

export async function verifyStaffPassword(user: StaffAuthUser, password: string) {
  if (!user.passwordHash) return false;
  return bcrypt.compare(password, user.passwordHash);
}

export type StartMfaResult =
  | {
      ok: true;
      challengeId: string;
      phoneMasked: string;
      destinationMasked: string;
      channel: MfaChannel;
      /** Only when STAFF_AUTH_EXPOSE_OTP=true (local/dev). */
      debugCode?: string;
    }
  | {
      ok: false;
      error: string;
      code: "NO_PHONE" | "SMS_CONFIG" | "NO_EMAIL" | "EMAIL_CONFIG" | "INVALID";
    };

function exposeOtp() {
  return process.env.NODE_ENV === "development" && process.env.STAFF_AUTH_EXPOSE_OTP === "true";
}

function okMfa(
  challengeId: string,
  destinationMasked: string,
  channel: MfaChannel,
  code: string
): StartMfaResult {
  return {
    ok: true,
    challengeId,
    phoneMasked: destinationMasked,
    destinationMasked,
    channel,
    ...(exposeOtp() ? { debugCode: code } : {}),
  };
}

async function sendSmsMfa(
  user: StaffAuthUser,
  purpose: AuthMfaPurpose
): Promise<StartMfaResult> {
  const phone = normalizeStaffPhone(user.phone);
  if (!phone) {
    return {
      ok: false,
      error:
        "Two-factor authentication is required. Ask an admin to add a mobile phone number to your employee profile, or use email instead.",
      code: "NO_PHONE",
    };
  }

  const from = await resolveSmsFromNumber(user.companyId);
  if (!from && !exposeOtp()) {
    return {
      ok: false,
      error:
        "SMS two-factor authentication is not configured. Set a company Twilio phone (Settings → Phone numbers) or TWILIO_PHONE_NUMBER.",
      code: "SMS_CONFIG",
    };
  }

  const code = String(randomInt(100000, 999999));
  const destinationMasked = maskPhone(phone);
  const copy = mfaOtpCopy(purpose);
  const challenge = await prisma.authMfaChallenge.create({
    data: {
      userId: user.id,
      purpose,
      codeHash: hashOpaque(code),
      phoneMasked: destinationMasked,
      channel: "SMS",
      expiresAt: new Date(Date.now() + MFA_TTL_MS),
    },
  });

  if (from) {
    try {
      await sendSms({
        companyId: user.companyId,
        from,
        to: phone,
        body: copy.sms(code),
        bypassCommsFreeze: true,
      });
    } catch (err) {
      console.error("[staff-auth] verification delivery failed");
      if (!exposeOtp()) {
        return { ok: false, error: twilioSendErrorMessage(err), code: "SMS_CONFIG" };
      }
    }
  }

  return okMfa(challenge.id, destinationMasked, "SMS", code);
}

async function sendEmailMfa(
  user: StaffAuthUser,
  purpose: AuthMfaPurpose
): Promise<StartMfaResult> {
  const to = user.email?.trim().toLowerCase();
  if (!to) {
    return {
      ok: false,
      error: "No email address is on this employee profile.",
      code: "NO_EMAIL",
    };
  }

  const from = getDefaultFromEmail();
  if ((!from || !isEmailConfigured()) && !exposeOtp()) {
    return {
      ok: false,
      error:
        "Email two-factor authentication is not configured. Set TWILIO_FROM_EMAIL or use the SMS code.",
      code: "EMAIL_CONFIG",
    };
  }

  const code = String(randomInt(100000, 999999));
  const destinationMasked = maskEmail(to);
  const copy = mfaOtpCopy(purpose);
  const challenge = await prisma.authMfaChallenge.create({
    data: {
      userId: user.id,
      purpose,
      codeHash: hashOpaque(code),
      phoneMasked: destinationMasked,
      channel: "EMAIL",
      expiresAt: new Date(Date.now() + MFA_TTL_MS),
    },
  });

  if (from && isEmailConfigured()) {
    try {
      await sendEmail({
        from,
        to: [to],
        subject: copy.subject,
        text: `Your Storm Sprinklers ${copy.label} code is ${code}. It expires in 10 minutes.\n\nIf you did not request this, you can ignore this email.`,
        html: `<p>Your Storm Sprinklers ${copy.label} code is <strong>${code}</strong>.</p><p>It expires in 10 minutes.</p><p>If you did not request this, you can ignore this email.</p>`,
      });
    } catch (err) {
      console.error("[staff-auth] verification delivery failed");
      if (!exposeOtp()) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Could not send the email code.",
          code: "EMAIL_CONFIG",
        };
      }
    }
  }

  return okMfa(challenge.id, destinationMasked, "EMAIL", code);
}

export async function startStaffMfaChallenge(
  user: StaffAuthUser,
  purpose: AuthMfaPurpose,
  options?: { channel?: MfaChannel }
): Promise<StartMfaResult> {
  const requested = options?.channel;

  if (requested === "EMAIL") {
    return sendEmailMfa(user, purpose);
  }
  if (requested === "SMS") {
    return sendSmsMfa(user, purpose);
  }

  const phone = normalizeStaffPhone(user.phone);
  if (phone) {
    const sms = await sendSmsMfa(user, purpose);
    if (sms.ok) return sms;
    const email = await sendEmailMfa(user, purpose);
    if (email.ok) return email;
    return sms;
  }

  return sendEmailMfa(user, purpose);
}

export type VerifyMfaResult =
  | { ok: true; user: StaffAuthUser; challengeId: string }
  | { ok: false; error: string };

export async function verifyStaffMfaChallenge(
  challengeId: string,
  code: string,
  purpose: AuthMfaPurpose,
): Promise<VerifyMfaResult> {
  const challenge = await prisma.authMfaChallenge.findUnique({
    where: { id: challengeId },
    include: {
      user: {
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
        },
      },
    },
  });

  if (!challenge || challenge.purpose !== purpose) {
    return { ok: false, error: "Invalid or expired verification code." };
  }
  if (challenge.consumedAt || challenge.expiresAt.getTime() < Date.now()) {
    return { ok: false, error: "Verification code expired. Sign in again." };
  }
  if (challenge.attempts >= MFA_MAX_ATTEMPTS) {
    return { ok: false, error: "Too many attempts. Sign in again." };
  }
  if (challenge.user.status !== "ACTIVE") {
    return { ok: false, error: "Account is not active." };
  }

  const match = hashOpaque(String(code).trim()) === challenge.codeHash;
  if (!match) {
    const failed = await prisma.authMfaChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
      select: { attempts: true },
    });
    await writeSecurityAuditEvent({
      event: failed.attempts === MFA_MAX_ATTEMPTS ? "REPEATED_FAILURES" : "MFA_FAILURE",
      outcome: "FAILURE", companyId: challenge.user.companyId, resourceType: "User", resourceId: challenge.user.id,
    });
    return { ok: false, error: "Invalid verification code." };
  }

  const claimed = await prisma.authMfaChallenge.updateMany({
    where: { id: challenge.id, consumedAt: null, attempts: { lt: MFA_MAX_ATTEMPTS },
      expiresAt: { gt: new Date() }, purpose, user: { status: "ACTIVE", systemKind: null } },
    data: { verifiedAt: new Date(), consumedAt: new Date() },
  });
  if (!claimed.count) return { ok: false, error: "Verification code expired. Sign in again." };

  return { ok: true, user: challenge.user, challengeId: challenge.id };
}

export type CompanyChoice = {
  companyId: string;
  companyName: string;
  userId: string;
};

export type BeginStaffLoginResult =
  | {
      ok: true;
      mfaRequired: false;
      user: StaffAuthUser;
    }
  | {
      ok: true;
      mfaRequired: true;
      challengeId: string;
      phoneMasked: string;
      destinationMasked: string;
      channel: MfaChannel;
      debugCode?: string;
    }
  | {
      ok: true;
      needsCompanyChoice: true;
      mfaRequired?: never;
      companies: CompanyChoice[];
    }
  | {
      ok: false;
      error: string;
      code: "NO_PHONE" | "SMS_CONFIG" | "NO_EMAIL" | "EMAIL_CONFIG" | "INVALID";
    };

export async function beginStaffPasswordLogin(
  email: string,
  password: string,
  purpose: AuthMfaPurpose,
  companyId?: string | null
): Promise<BeginStaffLoginResult> {
  const accounts = await findActiveStaffAccountsByEmail(email);
  if (!accounts.length) {
    return { ok: false, error: "Invalid email or password.", code: "INVALID" };
  }

  const matched: StaffAuthUser[] = [];
  for (const account of accounts) {
    if (await verifyStaffPassword(account, password)) matched.push(account);
  }
  if (!matched.length) {
    return { ok: false, error: "Invalid email or password.", code: "INVALID" };
  }

  let user: StaffAuthUser | undefined;
  if (companyId) {
    user = matched.find((a) => a.companyId === companyId);
    if (!user) {
      return { ok: false, error: "Invalid email or password.", code: "INVALID" };
    }
  } else if (matched.length === 1) {
    user = matched[0];
  } else {
    const companies = await prisma.company.findMany({
      where: { id: { in: matched.map((m) => m.companyId) } },
      select: { id: true, name: true },
    });
    const nameById = new Map(companies.map((c) => [c.id, c.name]));
    return {
      ok: true,
      needsCompanyChoice: true,
      companies: matched.map((m) => ({
        companyId: m.companyId,
        companyName: nameById.get(m.companyId) ?? "Company",
        userId: m.id,
      })),
    };
  }

  // App Store review / Apple demo technician — password only, no SMS MFA.
  if (user.appleDemoAccount) {
    return { ok: true, mfaRequired: false, user };
  }

  const mfa = await startStaffMfaChallenge(user, purpose);
  if (!mfa.ok) return mfa;
  return {
    ok: true,
    mfaRequired: true,
    challengeId: mfa.challengeId,
    phoneMasked: mfa.phoneMasked,
    destinationMasked: mfa.destinationMasked,
    channel: mfa.channel,
    ...(mfa.debugCode ? { debugCode: mfa.debugCode } : {}),
  };
}

function ticketSecret() {
  const shared =
    process.env.STAFF_AUTH_TICKET_SECRET?.trim() ||
    process.env.LMS_INTEGRATION_KEY?.trim() ||
    getAuthSecret();
  return new TextEncoder().encode(shared);
}

/** Short-lived ticket so LMS can create a session after CRM MFA. */
export async function issueLmsAuthTicket(user: StaffAuthUser) {
  return new SignJWT({
    email: user.email,
    crmUserId: user.id,
    name: user.name,
    role: user.role,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(TICKET_TTL)
    .setAudience("lms-staff-auth")
    .sign(ticketSecret());
}

export async function verifyLmsAuthTicket(ticket: string) {
  const { payload } = await jwtVerify(ticket, ticketSecret(), {
    audience: "lms-staff-auth",
  });
  const crmUserId = String(payload.sub ?? "");
  const email = String(payload.email ?? "").toLowerCase();
  if (!crmUserId || !email) throw new Error("Invalid ticket");
  return {
    crmUserId,
    email,
    name: payload.name ? String(payload.name) : null,
    role: payload.role ? String(payload.role) : "EMPLOYEE",
  };
}

export async function requestPasswordReset(
  email: string,
  returnTo?: string | null,
  requestOrigin?: string | null
) {
  const users = await prisma.user.findMany({
    where: {
      email: email.toLowerCase().trim(),
      status: "ACTIVE",
      systemKind: null,
      passwordHash: { not: null },
      role: { not: "AFFILIATE" },
    },
    select: { id: true, email: true, company: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
  // Always return success wording to avoid account enumeration.
  if (!users.length) return { ok: true as const };

  const from = getDefaultFromEmail();
  if (!from) return { ok: true as const };
  // Each company gets an independent token. Never change sibling accounts.
  for (const user of users) {
    const raw = randomBytes(32).toString("hex");
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashOpaque(raw), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
    });
    const resetUrl = getAppBaseUrl(requestOrigin) + buildResetPasswordPath(raw, returnTo);
    await sendEmail({
      from, to: [user.email], disableTracking: true, omitHtml: true,
      subject: "Reset your Radar password",
      text: "Reset your password for " + user.company.name + " within 15 minutes.\n\n" + resetUrl +
        "\n\nIf you did not request this, ignore this email.",
    }).catch(() => console.error("[staff-auth] Reset email delivery failed"));
  }
  return { ok: true as const };
}

export type SendStaffSetupEmailResult =
  | { ok: true }
  | { ok: false; error: string };

/** Send a newly-created employee a one-time link to choose their own password. */
export async function sendStaffSetupEmail(
  userId: string,
  requestOrigin?: string | null
): Promise<SendStaffSetupEmailResult> {
  const user = await prisma.user.findFirst({
    where: { id: userId, status: "ACTIVE", systemKind: null },
    select: { id: true, email: true },
  });
  if (!user) return { ok: false, error: "Employee account was not found." };

  const from = getDefaultFromEmail();
  if (!from || !isEmailConfigured()) {
    return {
      ok: false,
      error: "Outbound email is not configured. The employee can use Forgot password after email is configured.",
    };
  }

  const raw = randomBytes(32).toString("hex");
  const token = await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashOpaque(raw),
      expiresAt: new Date(Date.now() + SETUP_TTL_MS),
    },
  });

  const base = getAppBaseUrl(requestOrigin);
  const setupUrl = `${base}${buildResetPasswordPath(raw, "/login")}`;

  try {
    await sendEmail({
      from,
      to: [user.email],
      subject: "Set up your Storm Sprinklers account",
      text: `Your Storm Sprinklers staff account is ready. Choose your password using this link (expires in 7 days):\n\n${setupUrl}\n\nAfter setting your password, sign in with your email. Verification codes can be sent by email or SMS.`,
      html: `<p>Your Storm Sprinklers staff account is ready.</p><p><a href="${setupUrl}">Choose your password and sign in</a></p><p>This link expires in 7 days. After setting your password, sign in with your email. Verification codes can be sent by email or SMS.</p>`,
    });
  } catch (error) {
    await prisma.passwordResetToken.delete({ where: { id: token.id } }).catch(() => undefined);
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not send the account setup email.",
    };
  }

  return { ok: true };
}

export async function resetStaffPassword(rawToken: string, newPassword: string) {
  if (newPassword.length < 8) {
    return { ok: false as const, error: "Password must be at least 8 characters." };
  }

  const tokenHash = hashOpaque(rawToken.trim());
  const row = await prisma.passwordResetToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!row || row.usedAt || row.expiresAt.getTime() < Date.now()) {
    return { ok: false as const, error: "This reset link is invalid or has expired." };
  }
  if (row.user.status !== "ACTIVE") {
    return { ok: false as const, error: "Account is not active." };
  }

  const passwordHash = await bcrypt.hash(newPassword, 12);
  const changed = await prisma.$transaction(async tx => {
    const claim = await tx.passwordResetToken.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (!claim.count) return false;
    await tx.user.update({
      where: { id: row.userId, email: row.user.email, status: "ACTIVE", systemKind: null },
      data: { passwordHash },
    });
    await tx.passwordResetToken.updateMany({
      where: { userId: row.userId, usedAt: null }, data: { usedAt: new Date() },
    });
    return true;
  });
  return changed ? { ok: true as const } : { ok: false as const, error: "This link has expired." };
}
