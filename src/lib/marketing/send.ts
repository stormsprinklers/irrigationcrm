import { campaignSms, limitMessage } from "./sms-budget";
import { PermanentSmsError, permanentSmsCode } from "@/lib/inbox/sms-policy";
import {
  CampaignChannel,
  CampaignEnrollmentStatus,
  CampaignStatus,
  CampaignType,
} from "@prisma/client";
import { sendCompanyEmail } from "@/lib/inbox/email-branding";
import { sendSms } from "@/lib/inbox/twilio";
import { twilioSmsStatusCallbackUrl } from "@/lib/app-url";
import { isContactBlocked, normalizePhone } from "@/lib/inbox/contacts";
import { phoneDigitsKey } from "@/lib/inbox/phone";
import { assertOutboundCommsEnabled, getOutboundCommsState } from "@/lib/communications/outbound-guard";
import {
  clampToCampaignInitialOutreachWindow,
  clampToCampaignSendWindow,
  isWithinCampaignInitialOutreachWindow,
  isWithinCampaignSendWindow,
} from "@/lib/communications/send-window";
import { addZonedCalendarDays, startOfZonedDay } from "@/lib/datetime/zoned";
import { queryAudienceCustomers } from "@/lib/marketing/audience";
import { buildCampaignStats, mergeCampaignStatsJson } from "@/lib/marketing/stats";
import type { AudienceFilters, CampaignStats, DripSettings } from "@/lib/marketing/types";
import { buildMarketingEmailPayload, campaignPlainBodyText, ensureCampaignGreeting, signatureFieldsFromCompany } from "@/lib/marketing/outbound-email";
import { marketingUnsubscribeUrl, oneClickUnsubscribeHeaders } from "@/lib/marketing/unsubscribe";
import { isMarketingPhoneSuppressed } from "@/lib/marketing/opt-out";
import {
  resolveMarketingEmailFrom,
  resolveMarketingSenderName,
  resolveMarketingSmsFrom,
} from "@/lib/marketing/sender";
import { notifyAdminsCampaignQuietHours } from "@/lib/marketing/quiet-hours-notify";
import { prisma } from "@/lib/prisma";
import { renderMarketingMergeFields } from "@/lib/marketing/render-merge";
import { recordCampaignSmsInThread } from "@/lib/marketing/sms-thread";

const BATCH_SIZE = 50;

export type { CampaignStats };

export async function buildCampaignRecipients(campaignId: string) {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: {
      list: { include: { members: { include: { customer: true } } } },
    },
  });
  if (!campaign) throw new Error("Campaign not found");

  const existing = await prisma.campaignRecipient.count({ where: { campaignId } });
  if (existing > 0) return;

  let entries: Array<{
    customerId?: string;
    email?: string;
    phone?: string;
  }> = [];

  const filters = campaign.audienceFilters as AudienceFilters | null;
  const requiredList = (filters as { requiredContactListId?: string } | null)?.requiredContactListId;
  if ((requiredList && requiredList !== campaign.listId) ||
      (campaign.listId && (!campaign.list?.members.length || campaign.list.companyId !== campaign.companyId ||
        campaign.list.members.some(member => member.customer && member.customer.companyId !== campaign.companyId)))) {
    throw new Error("Contact list is empty or unavailable. Review the audience before sending.");
  }
  if (!requiredList && filters && Object.keys(filters).some((k) => {
    const v = filters[k as keyof AudienceFilters];
    return Array.isArray(v) ? v.length > 0 : Boolean(v);
  })) {
    const customers = await queryAudienceCustomers(
      campaign.companyId,
      campaign.channel,
      filters
    );
    entries = customers.map((c) => ({
      customerId: c.id,
      email: c.email ?? undefined,
      phone: c.phone ?? undefined,
    }));
  } else if (campaign.list?.members.length) {
    entries = campaign.list.members.map((m) => ({
      customerId: m.customerId ?? undefined,
      email: m.email ?? m.customer?.email ?? undefined,
      phone: m.phone ?? m.customer?.phone ?? undefined,
    }));
  } else {
    const customers = await queryAudienceCustomers(
      campaign.companyId,
      campaign.channel,
      null
    );
    entries = customers.map((c) => ({
      customerId: c.id,
      email: c.email ?? undefined,
      phone: c.phone ?? undefined,
    }));
  }

  const unique = new Map<string, (typeof entries)[0]>();
  for (const entry of entries) {
    const key =
      campaign.channel === CampaignChannel.EMAIL
        ? entry.email?.trim().toLowerCase()
        : phoneDigitsKey(entry.phone);
    if (!key) continue;
    if (!unique.has(key)) unique.set(key, entry);
  }

  if (unique.size === 0) return;

  await prisma.campaignRecipient.createMany({
    data: Array.from(unique.values()).map((entry) => ({
      campaignId,
      customerId: entry.customerId ?? null,
      email: entry.email ?? null,
      phone: entry.phone ?? null,
      status: "pending",
      channel: campaign.channel,
    })),
  });
}

async function refreshCampaignStats(campaignId: string) {
  const [all, campaign] = await Promise.all([
    prisma.campaignRecipient.findMany({
      where: { campaignId },
      select: { status: true, openedAt: true, clickCount: true },
    }),
    prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { statsJson: true },
    }),
  ]);
  const stats = mergeCampaignStatsJson(campaign?.statsJson, buildCampaignStats(all));
  await prisma.campaign.update({
    where: { id: campaignId },
    data: { statsJson: stats },
  });
  return stats;
}

async function sendToRecipient(
  campaign: {
    id: string;
    companyId: string;
    channel: CampaignChannel;
    subject: string | null;
    name: string;
    bodyText: string;
    bodyHtml: string | null;
    dripSettings?: unknown;
    company: {
      sendgridFrom: string | null;
      marketingSendgridFrom?: string | null;
      twilioPhone: string | null;
      marketingTwilioPhone?: string | null;
      name: string;
      phone?: string | null;
      timezone?: string | null;
      portalSlug?: string | null;
      bookingSlug?: string | null;
      websiteBookingUrl?: string | null;
      customerBaseUrl?: string | null;
      googleReviewUrl?: string | null;
      websiteBaseUrl?: string | null;
      termsOfServiceUrl?: string | null;
      privacyPolicyUrl?: string | null;
      emailSenderName: string | null;
      emailLogoUrl: string | null;
      supportEmail?: string | null;
      website?: string | null;
      address?: string | null;
      city?: string | null;
      state?: string | null;
      zip?: string | null;
    };
  },
  recipient: {
    id: string;
    customerId?: string | null;
    email: string | null;
    phone: string | null;
  },
  content?: {
    channel?: CampaignChannel;
    subject?: string | null;
    bodyText?: string;
    bodyHtml?: string | null;
  }
) {
  const channel = content?.channel ?? campaign.channel;
  let subject = content?.subject ?? campaign.subject ?? campaign.name;
  let bodyText = channel === CampaignChannel.SMS ? (content?.bodyText ?? campaign.bodyText) : ensureCampaignGreeting(
    campaignPlainBodyText(content?.bodyHtml ?? campaign.bodyHtml, content?.bodyText ?? campaign.bodyText)
  );
  let bodyHtml = content?.bodyHtml ?? campaign.bodyHtml;
  const fromEmail = resolveMarketingEmailFrom(campaign.company);
  const branding = {
    companyName: campaign.company.name,
    sendgridFrom: fromEmail,
    emailSenderName: resolveMarketingSenderName({
      dripSettings: campaign.dripSettings,
      companySenderName: campaign.company.emailSenderName,
      companyName: campaign.company.name,
    }),
    emailLogoUrl: campaign.company.emailLogoUrl,
  };
  const fromPhone = resolveMarketingSmsFrom(campaign.company);

  const customerRecord = recipient.customerId
    ? await prisma.customer.findFirst({
        where: { id: recipient.customerId, companyId: campaign.companyId },
        select: {
          name: true,
          phone: true,
          address: true,
          city: true,
          state: true,
          zip: true,
          marketingEmailOptOut: true,
          marketingSmsOptOut: true,
          doNotService: true,
          properties: {
            orderBy: { isPrimary: "desc" },
            take: 1,
            select: { address: true, city: true, state: true, zip: true },
          },
        },
      })
    : null;

  // Imported list rows can lack a customerId. Respect a matching saved contact's
  // opt-out before sending to that address or number as well.
  if (!recipient.customerId) {
    const contactAddress = channel === CampaignChannel.EMAIL
      ? recipient.email?.trim()
      : recipient.phone ? normalizePhone(recipient.phone) : null;
    if (contactAddress) {
      const optedOutContact = await prisma.customer.findFirst({
        where: {
          companyId: campaign.companyId,
          AND: [
            { OR: channel === CampaignChannel.EMAIL
              ? [{ email: { equals: contactAddress, mode: "insensitive" } }, { emails: { some: { email: { equals: contactAddress, mode: "insensitive" } } } }]
              : [{ phone: contactAddress }, { phones: { some: { phone: contactAddress } } }] },
            { OR: [{ doNotService: true }, channel === CampaignChannel.EMAIL
              ? { marketingEmailOptOut: true } : { marketingSmsOptOut: true }] },
          ],
        },
        select: { id: true },
      });
      if (optedOutContact) {
        await prisma.campaignRecipient.update({
          where: { id: recipient.id },
          data: { status: "opt_out", error: "Marketing opt-out" },
        });
        return false;
      }
    }
  }

  if (customerRecord?.doNotService) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "opt_out", error: "Do not service" },
    });
    return false;
  }
  if (
    await isMarketingPhoneSuppressed(
      campaign.companyId,
      customerRecord?.phone ?? recipient.phone
    )
  ) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "opt_out", error: "STOP reply — opted out of marketing" },
    });
    return false;
  }
  if (recipient.customerId && channel === CampaignChannel.EMAIL && customerRecord?.marketingEmailOptOut) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "opt_out", error: "Marketing email opt-out" },
    });
    return false;
  }
  if (recipient.customerId && channel === CampaignChannel.SMS && customerRecord?.marketingSmsOptOut) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "opt_out", error: "Marketing SMS opt-out" },
    });
    return false;
  }

  const personalized = renderMarketingMergeFields({
    company: campaign.company,
    customer: customerRecord,
    property: customerRecord?.properties[0] ?? null,
    subject,
    bodyText,
    bodyHtml,
  });
  subject = personalized.subject;
  bodyText = personalized.bodyText;
  bodyHtml = personalized.bodyHtml;

  const blocked = await isContactBlocked(
    campaign.companyId,
    recipient.phone,
    recipient.email
  );
  if (blocked) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "opt_out", error: "Contact blocked" },
    });
    return false;
  }

  if (channel === CampaignChannel.SMS) {
    const phone = recipient.phone;
    if (!phone || !fromPhone) {
      await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: { status: "failed", error: "Missing phone or Twilio number" },
      });
      return false;
    }
    const body = campaignSms(campaign.company.name, bodyText);
    if (body.length > 160) throw new PermanentSmsError(21617, limitMessage);
    const msg = await sendSms({
      companyId: campaign.companyId,
      from: fromPhone,
      to: phone,
      body,
      statusCallback: twilioSmsStatusCallbackUrl(),
    });
    await recordCampaignSmsInThread({
      companyId: campaign.companyId,
      customerId: recipient.customerId,
      phone,
      body: msg.body || body,
      twilioMessageSid: msg.sid,
    });
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "sent", sentAt: new Date(), twilioMessageSid: msg.sid },
    });
    return true;
  }

  const email = recipient.email;
  if (!email || !fromEmail) {
    await prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: "failed", error: "Missing email or sender" },
    });
    return false;
  }

  const unsubscribeUrl = recipient.customerId
    ? marketingUnsubscribeUrl(
        recipient.customerId,
        campaign.companyId,
        campaign.company.customerBaseUrl
      )
    : `mailto:${fromEmail}?subject=unsubscribe%20marketing`;

  const outbound = buildMarketingEmailPayload({
    bodyHtml,
    bodyText,
    unsubscribeUrl,
    recipientId: recipient.id,
    publicBaseUrl: campaign.company.customerBaseUrl,
    signature: signatureFieldsFromCompany(campaign.company),
  });

  const response = await sendCompanyEmail(branding, {
    companyId: campaign.companyId,
    to: [email],
    subject,
    text: outbound.text,
    html: outbound.html,
    headers: oneClickUnsubscribeHeaders(unsubscribeUrl),
    skipBranding: true,
    omitHtml: outbound.omitHtml,
    disableTracking: true,
  });
  await prisma.campaignRecipient.update({
    where: { id: recipient.id },
    data: {
      status: "sent",
      sentAt: new Date(),
      sendgridMessageId: response.messageId,
    },
  });
  return true;
}

export async function sendCampaignBatch(campaignId: string): Promise<{
  done: boolean;
  stats: CampaignStats;
  deferredForQuietHours?: boolean;
  deferredUntil?: string;
}> {
  const campaign = await prisma.campaign.findUnique({
    where: { id: campaignId },
    include: { company: true },
  });
  if (!campaign) throw new Error("Campaign not found");
  await assertOutboundCommsEnabled(
    campaign.companyId,
    campaign.channel === CampaignChannel.SMS ? "sms" : "email"
  );
  if (campaign.status === CampaignStatus.CANCELLED) {
    return { done: true, stats: buildCampaignStats([]) };
  }
  if (campaign.type === CampaignType.DRIP) {
    return { done: true, stats: buildCampaignStats([]) };
  }

  const companyTz = campaign.company.timezone;
  const now = new Date();
  if (!isWithinCampaignInitialOutreachWindow(now, companyTz)) {
    const resumeAt = clampToCampaignInitialOutreachWindow(now, companyTz);
    await prisma.campaign.update({
      where: { id: campaignId },
      data: { status: CampaignStatus.SENDING },
    });
    if (!isWithinCampaignSendWindow(now, companyTz)) {
      await notifyAdminsCampaignQuietHours({
        companyId: campaign.companyId,
        campaignId: campaign.id,
        campaignName: campaign.name,
        resumeAt,
        timeZone: companyTz,
      });
    }
    const stats = await refreshCampaignStats(campaignId);
    return {
      done: false,
      stats,
      deferredForQuietHours: !isWithinCampaignSendWindow(now, companyTz),
      deferredUntil: resumeAt.toISOString(),
    };
  }

  await prisma.campaign.update({
    where: { id: campaignId },
    data: { status: CampaignStatus.SENDING },
  });

  const pending = await prisma.campaignRecipient.findMany({
    where: { campaignId, status: "pending" },
    take: BATCH_SIZE,
  });

  if (pending.length === 0) {
    const stats = await refreshCampaignStats(campaignId);
    await prisma.campaign.update({
      where: { id: campaignId },
      data: {
        status: CampaignStatus.COMPLETED,
        sentAt: new Date(),
      },
    });
    return { done: true, stats };
  }

  for (const recipient of pending) {
    try {
      await sendToRecipient(campaign, recipient);
    } catch (err) {
      await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: "failed",
          error: err instanceof Error ? err.message : "Send failed",
        },
      });
    }
  }

  const remaining = await prisma.campaignRecipient.count({
    where: { campaignId, status: "pending" },
  });
  const stats = await refreshCampaignStats(campaignId);

  if (remaining === 0) {
    await prisma.campaign.update({
      where: { id: campaignId },
      data: {
        status: CampaignStatus.COMPLETED,
        sentAt: new Date(),
      },
    });
    return { done: true, stats };
  }

  return { done: false, stats };
}

export async function sendCampaign(campaignId: string) {
  await buildCampaignRecipients(campaignId);

  let done = false;
  let stats: CampaignStats = { sent: 0, delivered: 0, failed: 0, pending: 0 };
  let iterations = 0;
  const maxIterations = 200;
  let deferredForQuietHours = false;
  let scheduledFor: string | null = null;

  while (!done && iterations < maxIterations) {
    const result = await sendCampaignBatch(campaignId);
    done = result.done;
    stats = result.stats;
    iterations++;
    if (result.deferredUntil) {
      deferredForQuietHours = result.deferredForQuietHours === true;
      scheduledFor = result.deferredUntil;
      break;
    }
  }

  return { stats, deferredForQuietHours, scheduledFor };
}

export async function processPendingBlastSends() {
  const campaigns = await prisma.campaign.findMany({
    where: {
      type: CampaignType.BLAST,
      status: CampaignStatus.SENDING,
    },
    select: { id: true },
    take: 20,
  });
  let processed = 0;
  for (const campaign of campaigns) {
    await sendCampaignBatch(campaign.id);
    processed += 1;
  }
  return { processed };
}

export async function activateDripCampaign(campaignId: string) {
  const { activateFlowCampaign } = await import("@/lib/marketing/flow-engine");
  return activateFlowCampaign(campaignId);
}

export async function processDripSends() {
  const now = new Date();

  const enrollments = await prisma.campaignEnrollment.findMany({
    where: {
      status: CampaignEnrollmentStatus.ACTIVE,
      nextSendAt: { lte: now },
      campaign: { status: CampaignStatus.ACTIVE, type: CampaignType.DRIP },
    },
    include: {
      campaign: { include: { company: true, steps: { orderBy: { sortOrder: "asc" } } } },
      customer: { select: { id: true, name: true, email: true, phone: true } },
    },
    take: 200,
  });

  const sentCounts = new Map<string, { email: number; sms: number }>();
  const freezeByCompany = new Map<string, boolean>();
  const quietHoursNotified = new Set<string>();

  for (const enrollment of enrollments) {
    // Flow-engine enrollments are handled by processFlowEnrollments.
    if (enrollment.currentNodeId) continue;

    const campaign = enrollment.campaign;

    let frozen = freezeByCompany.get(campaign.companyId);
    if (frozen === undefined) {
      frozen = (await getOutboundCommsState(campaign.companyId)).disabled;
      freezeByCompany.set(campaign.companyId, frozen);
    }
    if (frozen) continue;
    const companyTz = campaign.company.timezone;
    const isInitialOutreach = enrollment.currentStepIndex === 0;
    const isAllowedNow = isInitialOutreach
      ? isWithinCampaignInitialOutreachWindow(now, companyTz)
      : isWithinCampaignSendWindow(now, companyTz);
    if (!isAllowedNow) {
      const resumeAt = isInitialOutreach
        ? clampToCampaignInitialOutreachWindow(now, companyTz)
        : clampToCampaignSendWindow(now, companyTz);
      await prisma.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { nextSendAt: resumeAt },
      });
      if (!isWithinCampaignSendWindow(now, companyTz) && !quietHoursNotified.has(campaign.id)) {
        quietHoursNotified.add(campaign.id);
        await notifyAdminsCampaignQuietHours({
          companyId: campaign.companyId,
          campaignId: campaign.id,
          campaignName: campaign.name,
          resumeAt,
          timeZone: companyTz,
        });
      }
      continue;
    }
    const dripSettings = (campaign.dripSettings ?? {}) as DripSettings;
    const emailsPerDay = dripSettings.emailsPerDay ?? 50;
    const smsPerDay = dripSettings.smsPerDay ?? 50;

    const counts = sentCounts.get(campaign.id) ?? { email: 0, sms: 0 };
    const step = campaign.steps[enrollment.currentStepIndex];
    if (!step) {
      await prisma.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { status: CampaignEnrollmentStatus.COMPLETED },
      });
      continue;
    }

    if (step.channel === CampaignChannel.EMAIL && counts.email >= emailsPerDay) continue;
    if (step.channel === CampaignChannel.SMS && counts.sms >= smsPerDay) continue;

    const todaySent = await prisma.campaignRecipient.count({
      where: {
        campaignId: campaign.id,
        channel: step.channel,
        sentAt: { gte: startOfZonedDay(now, companyTz) },
        status: { in: ["sent", "delivered"] },
      },
    });
    if (step.channel === CampaignChannel.EMAIL && todaySent >= emailsPerDay) continue;
    if (step.channel === CampaignChannel.SMS && todaySent >= smsPerDay) continue;

    const contact =
      step.channel === CampaignChannel.EMAIL
        ? enrollment.customer.email
        : enrollment.customer.phone;
    if (!contact) {
      await prisma.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { status: CampaignEnrollmentStatus.COMPLETED },
      });
      continue;
    }

    let recipient = await prisma.campaignRecipient.findFirst({
      where: {
        campaignId: campaign.id,
        customerId: enrollment.customerId,
        status: "pending",
      },
    });
    if (!recipient) {
      recipient = await prisma.campaignRecipient.create({
        data: {
          campaignId: campaign.id,
          customerId: enrollment.customerId,
          email: enrollment.customer.email,
          phone: enrollment.customer.phone,
          status: "pending",
          channel: step.channel,
        },
      });
    }

    try {
      await sendToRecipient(campaign, recipient, {
        channel: step.channel,
        subject: step.subject,
        bodyText: step.bodyText,
        bodyHtml: step.bodyHtml,
      });
      if (step.channel === CampaignChannel.EMAIL) counts.email++;
      else counts.sms++;
      sentCounts.set(campaign.id, counts);
    } catch (error) {
      const code = permanentSmsCode(error);
      if (step.channel !== CampaignChannel.SMS || !code) continue;
      await prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: code === 21610 ? "opt_out" : "failed",
          error: error instanceof Error ? error.message : "Permanent SMS rejection " + code,
        },
      });
    }

    const nextIndex = enrollment.currentStepIndex + 1;
    const nextStep = campaign.steps[nextIndex];
    if (!nextStep) {
      await prisma.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: { status: CampaignEnrollmentStatus.COMPLETED },
      });
    } else {
      const nextSendAt = clampToCampaignSendWindow(
        addZonedCalendarDays(now, nextStep.delayDays ?? 0, companyTz, {
          keepTime: true,
        }),
        companyTz
      );
      await prisma.campaignEnrollment.update({
        where: { id: enrollment.id },
        data: {
          currentStepIndex: nextIndex,
          nextSendAt,
        },
      });
    }

    await refreshCampaignStats(campaign.id);
  }

  return { processed: enrollments.length };
}
