import { escapeMessageHtml } from "./composed-message";
import { Channel } from "@prisma/client";
import { isEmailConfigured } from "@/lib/inbox/email";
import { sendCompanyEmail } from "@/lib/inbox/email-branding";
import { sendSms } from "@/lib/inbox/twilio";
import { recordOutboundCustomerSms } from "@/lib/inbox/record-outbound-sms";
import { twilioSmsStatusCallbackUrl } from "@/lib/app-url";
import { getCustomerBaseUrl } from "@/lib/company/customer-url";
import { prisma } from "@/lib/prisma";
import { getOutboundCommsState, DEFAULT_OUTBOUND_FREEZE_REASON } from "@/lib/communications/outbound-guard";
import { resolvePortalSlug } from "@/lib/portal/company";
import {
  appendMessagingPreferencesFooter,
  isAppointmentReminderEvent,
  messagingPreferencesUrlWithSlug,
} from "@/lib/marketing/unsubscribe";
import { assertCustomerCanReceiveNotifications } from "./guard";
import { technicianPhotoMediaUrl } from "./technician-photo";
import {
  buildTrackedUrlMap,
  injectTrackedUrlsInText,
  templateContextWithTrackedPlaceholders,
  type TrackedLinkKind,
} from "./tracked-links";
import { renderTemplate, type NotificationEvent, type TemplateContext } from "./templates";

export type NotificationRecipient = {
  customerId?: string;
  name?: string;
  email?: string | null;
  phone?: string | null;
};

export type SendResult = {
  emailSent: boolean;
  smsSent: boolean;
  skipped: string[];
  deliveryIds: string[];
};

export type SendOptions = {
  customMessage?: string;
  customSubject?: string;
  visitId?: string;
  invoiceId?: string;
  estimateId?: string;
  /** Assigned technician for visit notifications (e.g. en-route MMS photo). */
  technicianUserId?: string;
  /** Only send SMS (skip email). */
  smsOnly?: boolean;
  /** Only send email (skip SMS). */
  emailOnly?: boolean;
  /** Only send SMS if email fails or customer has no email. */
  smsBackupOnly?: boolean;
  /** Raw link placeholders to replace with tracked URLs. */
  linkPlaceholders?: Partial<Record<TrackedLinkKind, string>>;
  /** Extra HTML appended after the templated email body (e.g. receipt photos). */
  htmlAppend?: string;
  /** Extra plain text appended to email text and SMS. */
  textAppend?: string;
  /** Files attached to the email (base64), e.g. estimate/receipt PDFs. */
  emailAttachments?: Array<{
    filename: string;
    contentType: string;
    content: string;
  }>;
  /** A staff member explicitly chose this channel, so its branded template may
   * be used even when the per-channel automation rule is disabled. */
  explicitChannelSend?: boolean;
};

const EVENT_TOGGLE_MAP: Record<NotificationEvent, keyof CompanyNotifyFlags | null> = {
  VISIT_SCHEDULED: "notifyVisitScheduled",
  VISIT_TIME_UPDATED: "notifyVisitTimeUpdated",
  VISIT_CANCELLED: "notifyVisitCancelled",
  VISIT_COMPLETED: "notifyVisitCompleted",
  VISIT_EN_ROUTE: "notifyVisitEnRoute",
  REVIEW_REQUEST: "notifyReviewRequest",
  INVOICE_SENT: null,
  INVOICE_REMINDER: null,
  INVOICE_PAID_RECEIPT: "notifyInvoicePaid",
  INVOICE_PAYMENT_FAILED: "notifyInvoicePaymentFailed",
  ESTIMATE_SENT: "notifyEstimateSent",
  ESTIMATE_FOLLOW_UP: "notifyEstimateFollowUp",
  FEEDBACK_SURVEY: "notifyFeedbackSurvey",
  LEAD_ACKNOWLEDGED: null,
};

type CompanyNotifyFlags = {
  notifyVisitScheduled: boolean;
  notifyVisitTimeUpdated: boolean;
  notifyVisitCancelled: boolean;
  notifyVisitCompleted: boolean;
  notifyVisitEnRoute: boolean;
  notifyReviewRequest: boolean;
  notifyInvoicePaid: boolean;
  notifyInvoicePaymentFailed: boolean;
  notifyEstimateSent: boolean;
  notifyEstimateFollowUp: boolean;
  notifyFeedbackSurvey: boolean;
};

async function isEventEnabled(
  company: CompanyNotifyFlags,
  event: NotificationEvent
): Promise<boolean> {
  const key = EVENT_TOGGLE_MAP[event];
  if (!key) return true;
  return company[key];
}

export async function sendOperationalNotification(params: {
  companyId: string;
  event: NotificationEvent;
  recipient: NotificationRecipient;
  context: TemplateContext;
  options?: SendOptions;
}): Promise<SendResult> {
  const result: SendResult = { emailSent: false, smsSent: false, skipped: [], deliveryIds: [] };
  const options = params.options ?? {};

  const freeze = await getOutboundCommsState(params.companyId);
  if (freeze.disabled) {
    const detail = freeze.reason?.trim() || DEFAULT_OUTBOUND_FREEZE_REASON;
    result.skipped.push(`Outbound communications disabled: ${detail}`);
    return result;
  }

  const guard = await assertCustomerCanReceiveNotifications({
    companyId: params.companyId,
    customerId: params.recipient.customerId,
    phone: params.recipient.phone,
    email: params.recipient.email,
  });
  if (!guard.allowed) {
    result.skipped.push(guard.reason);
    return result;
  }

  let messagingPrefs: {
    appointmentReminderEmailOptOut: boolean;
    appointmentReminderSmsOptOut: boolean;
  } | null = null;
  if (params.recipient.customerId) {
    messagingPrefs = await prisma.customer.findFirst({
      where: { id: params.recipient.customerId, companyId: params.companyId },
      select: {
        appointmentReminderEmailOptOut: true,
        appointmentReminderSmsOptOut: true,
      },
    });
  }

  const company = await prisma.company.findUnique({
    where: { id: params.companyId },
    select: {
      name: true,
      twilioPhone: true,
      sendgridFrom: true,
      emailSenderName: true,
      emailLogoUrl: true,
      termsOfServiceUrl: true,
      privacyPolicyUrl: true,
      portalSlug: true,
      bookingSlug: true,
      websiteBookingUrl: true,
      customerBaseUrl: true,
      notifyVisitScheduled: true,
      notifyVisitTimeUpdated: true,
      notifyVisitCancelled: true,
      notifyVisitCompleted: true,
      notifyVisitEnRoute: true,
      notifyVisitEnRouteIncludeTechnicianPhoto: true,
      notifyReviewRequest: true,
      notifyInvoicePaid: true,
      notifyInvoicePaymentFailed: true,
      notifyEstimateSent: true,
      notifyEstimateFollowUp: true,
      notifyFeedbackSurvey: true,
    },
  });
  if (!company) return result;

  const manualPaidReceipt =
    params.event === "INVOICE_PAID_RECEIPT" && options.explicitChannelSend && (options.emailOnly || options.smsOnly);
  if (!manualPaidReceipt && !(await isEventEnabled(company, params.event))) {
    result.skipped.push(`${params.event} notifications disabled`);
    return result;
  }

  const requestedChannel = options.emailOnly
    ? Channel.EMAIL
    : options.smsOnly
      ? Channel.SMS
      : null;
  let rules: Array<{ template: { channel: Channel; body: string; subject?: string | null } }> =
    await prisma.notificationRule.findMany({
      where: {
        companyId: params.companyId,
        event: params.event,
        enabled: true,
        ...(requestedChannel ? { template: { channel: requestedChannel } } : {}),
      },
      include: { template: true },
      ...(manualPaidReceipt ? { orderBy: { updatedAt: "desc" }, take: 1 } : {}),
    });
  if (rules.length === 0 && options.explicitChannelSend) {
    rules = await prisma.notificationRule.findMany({
      where: {
        companyId: params.companyId,
        event: params.event,
        ...(requestedChannel ? { template: { channel: requestedChannel } } : {}),
      },
      include: { template: true },
      ...(manualPaidReceipt ? { orderBy: { updatedAt: "desc" }, take: 1 } : {}),
    });
  }
  if (rules.length === 0 && manualPaidReceipt) {
    const { DEFAULT_TEMPLATES } = await import("./templates");
    const template = DEFAULT_TEMPLATES.find(
      (item) => item.event === params.event && item.channel === Channel.EMAIL
    );
    if (options.smsOnly && options.customMessage) rules = [{ template: { channel: Channel.SMS, body: options.customMessage } }];
    else if (template) rules = [{ template }];
  }
  if (rules.length === 0) return result;

  let technicianPhotoUrl: string | null = null;
  if (
    params.event === "VISIT_EN_ROUTE" &&
    company.notifyVisitEnRouteIncludeTechnicianPhoto &&
    options.technicianUserId
  ) {
    const technician = await prisma.user.findFirst({
      where: { id: options.technicianUserId, companyId: params.companyId },
      select: { photoUrl: true },
    });
    technicianPhotoUrl = technicianPhotoMediaUrl({
      userId: options.technicianUserId,
      photoUrl: technician?.photoUrl,
    });
  }

  const linkPlaceholders = Object.fromEntries(
    Object.entries(options.linkPlaceholders ?? {}).filter(([, v]) => Boolean(v))
  ) as NonNullable<SendOptions["linkPlaceholders"]>;

  const baseContext: TemplateContext = {
    ...params.context,
    companyName: company.name,
    company_name: company.name,
    terms_of_service_url: company.termsOfServiceUrl?.trim() ?? "",
    privacy_policy_url: company.privacyPolicyUrl?.trim() ?? "",
    customerName: params.recipient.name ?? params.context.customerName ?? "Customer",
  };

  const renderContext = templateContextWithTrackedPlaceholders(baseContext, linkPlaceholders);

  const branding = {
    companyName: company.name,
    sendgridFrom: company.sendgridFrom,
    emailSenderName: company.emailSenderName,
    emailLogoUrl: company.emailLogoUrl,
  };

  let emailAttempted = false;
  let emailFailed = false;

  for (const rule of rules) {
    if (options.smsOnly && rule.template.channel === Channel.EMAIL) continue;
    if (options.emailOnly && rule.template.channel === Channel.SMS) continue;
    if (options.smsBackupOnly && rule.template.channel === Channel.SMS) continue;

    const delivery = await prisma.notificationDelivery.create({
      data: {
        companyId: params.companyId,
        customerId: params.recipient.customerId ?? null,
        event: params.event,
        channel: rule.template.channel,
        visitId: options.visitId ?? null,
        invoiceId: options.invoiceId ?? null,
        estimateId: options.estimateId ?? null,
      },
    });
    result.deliveryIds.push(delivery.id);

    const urlMap = await buildTrackedUrlMap(
      delivery.id,
      linkPlaceholders,
      getCustomerBaseUrl(company)
    );

    let body = options.customMessage ?? renderTemplate(rule.template.body, renderContext);
    if (params.event === "VISIT_EN_ROUTE" && rule.template.channel === Channel.SMS &&
        renderContext.technician_eta && !body.includes(String(renderContext.technician_eta))) {
      body += "\n" + renderContext.technician_eta;
    }
    body = injectTrackedUrlsInText(body, urlMap);
    const fullText = options.textAppend
      ? `${body}\n\n${injectTrackedUrlsInText(options.textAppend, urlMap)}`
      : body;

    if (rule.template.channel === Channel.EMAIL && !options.smsOnly) {
      if (
        isAppointmentReminderEvent(params.event) &&
        messagingPrefs?.appointmentReminderEmailOptOut
      ) {
        result.skipped.push("appointment reminder email opt-out");
        continue;
      }
      const to = params.recipient.email;
      if (!to || !isEmailConfigured()) {
        emailFailed = true;
        continue;
      }
      emailAttempted = true;
      try {
        const subject = renderTemplate(
          options.customSubject ?? rule.template.subject ?? `${company.name} notification`,
          renderContext
        );
        let html = body
          .split("\n")
          .map((line) => `<p>${options.customMessage !== undefined ? escapeMessageHtml(line) : line}</p>`)
          .join("");
        if (options.htmlAppend) {
          html += injectTrackedUrlsInText(options.htmlAppend, urlMap);
        }
        const portalSlug = resolvePortalSlug(company);
        if (params.recipient.customerId && portalSlug) {
          html = appendMessagingPreferencesFooter(
            html,
            messagingPreferencesUrlWithSlug(
              params.recipient.customerId,
              params.companyId,
              portalSlug,
              company.customerBaseUrl
            )
          );
        }
        await sendCompanyEmail(branding, {
          companyId: params.companyId,
          to: [to],
          subject: injectTrackedUrlsInText(subject, urlMap),
          text: fullText,
          html,
          attachments: options.emailAttachments,
        });
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { emailSent: true },
        });
        result.emailSent = true;
      } catch {
        emailFailed = true;
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { emailFailedAt: new Date() },
        });
      }
    }

    if (rule.template.channel === Channel.SMS) {
      if (options.emailOnly) continue;
      if (
        isAppointmentReminderEvent(params.event) &&
        messagingPrefs?.appointmentReminderSmsOptOut
      ) {
        result.skipped.push("appointment reminder SMS opt-out");
        continue;
      }
      const to = params.recipient.phone;
      if (!to || !company.twilioPhone || !process.env.TWILIO_ACCOUNT_SID) continue;
      if (options.smsBackupOnly && !emailFailed && emailAttempted && result.emailSent) continue;
      if (options.smsBackupOnly && !emailAttempted && params.recipient.email) continue;

      try {
        const twilioMessage = await sendSms({
          companyId: params.companyId,
          from: company.twilioPhone,
          to,
          body: fullText,
          mediaUrl:
            params.event === "VISIT_EN_ROUTE" && technicianPhotoUrl ? [technicianPhotoUrl] : undefined,
          statusCallback: twilioSmsStatusCallbackUrl(),
        });
        await recordOutboundCustomerSms({
          companyId: params.companyId,
          customerId: params.recipient.customerId,
          to,
          body: twilioMessage.body || fullText,
          twilioMessageSid: twilioMessage.sid,
        }).catch((error) => console.error("Failed to record notification SMS in thread", error));
        await prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: { smsSent: true },
        });
        result.smsSent = true;
      } catch {
        // best-effort
      }
    }
  }

  if (options.smsBackupOnly && emailAttempted && !result.emailSent && !result.smsSent) {
    const smsRules = rules.filter((r) => r.template.channel === Channel.SMS);
    for (const rule of smsRules) {
      const delivery = await prisma.notificationDelivery.create({
        data: {
          companyId: params.companyId,
          customerId: params.recipient.customerId ?? null,
          event: params.event,
          channel: Channel.SMS,
          visitId: options.visitId ?? null,
          invoiceId: options.invoiceId ?? null,
          estimateId: options.estimateId ?? null,
        },
      });
      result.deliveryIds.push(delivery.id);

      const urlMap = await buildTrackedUrlMap(
        delivery.id,
        linkPlaceholders,
        getCustomerBaseUrl(company)
      );

      const body = injectTrackedUrlsInText(
        options.textAppend
          ? `${renderTemplate(rule.template.body, renderContext)}\n\n${options.textAppend}`
          : renderTemplate(rule.template.body, renderContext),
        urlMap
      );
      const to = params.recipient.phone;
      if (!to || !company.twilioPhone) continue;
      try {
        const twilioMessage = await sendSms({
          companyId: params.companyId,
          from: company.twilioPhone,
          to,
          body,
          mediaUrl: params.event === "VISIT_EN_ROUTE" && technicianPhotoUrl ? [technicianPhotoUrl] : undefined,
          statusCallback: twilioSmsStatusCallbackUrl(),
        });
        await recordOutboundCustomerSms({
          companyId: params.companyId,
          customerId: params.recipient.customerId,
          to,
          body: twilioMessage.body || body,
          twilioMessageSid: twilioMessage.sid,
        }).catch((error) => console.error("Failed to record backup SMS in thread", error));
        await prisma.notificationDelivery.update({ where: { id: delivery.id }, data: { smsSent: true } });
        result.smsSent = true;
        break;
      } catch {
        // best-effort
      }
    }
  }

  return result;
}

export async function ensureDefaultNotificationTemplates(companyId: string) {
  const { DEFAULT_TEMPLATES } = await import("./templates");

  const defaultEnabled = new Set<NotificationEvent>([
    "VISIT_SCHEDULED",
    "VISIT_EN_ROUTE",
    "VISIT_TIME_UPDATED",
    "VISIT_CANCELLED",
    "VISIT_COMPLETED",
    "REVIEW_REQUEST",
    "INVOICE_PAID_RECEIPT",
    "INVOICE_PAYMENT_FAILED",
    "ESTIMATE_SENT",
    "FEEDBACK_SURVEY",
    "ESTIMATE_FOLLOW_UP",
    "LEAD_ACKNOWLEDGED",
  ]);

  for (const tpl of DEFAULT_TEMPLATES) {
    const existing = await prisma.notificationTemplate.findFirst({
      where: { companyId, slug: tpl.slug, channel: tpl.channel },
    });

    // Upgrade stock on-my-way SMS to include live track link when still on the old default.
    if (
      existing &&
      tpl.slug === "visit_en_route" &&
      tpl.channel === "SMS" &&
      !existing.body.includes("{track_link}") &&
      existing.body.includes("{technician_eta}") &&
      existing.body.includes("is on the way")
    ) {
      await prisma.notificationTemplate.update({
        where: { id: existing.id },
        data: { body: tpl.body },
      });
    }

    if (
      existing &&
      tpl.slug === "lead_acknowledged" &&
      existing.body.includes("{estimate_range}") &&
      existing.body.includes("{booking_link}") &&
      (existing.body.includes("Ballpark:") || existing.body.includes("Book a time with us:"))
    ) {
      await prisma.notificationTemplate.update({
        where: { id: existing.id },
        data: { name: tpl.name, subject: tpl.subject ?? existing.subject, body: tpl.body },
      });
    }

    const template =
      existing ??
      (await prisma.notificationTemplate.create({
        data: {
          companyId,
          channel: tpl.channel,
          slug: tpl.slug,
          name: tpl.name,
          subject: tpl.subject ?? null,
          body: tpl.body,
        },
      }));

    const ruleExists = await prisma.notificationRule.findFirst({
      where: { companyId, event: tpl.event, templateId: template.id },
    });

    if (!ruleExists) {
      await prisma.notificationRule.create({
        data: {
          companyId,
          event: tpl.event,
          templateId: template.id,
          enabled: defaultEnabled.has(tpl.event),
        },
      });
    }
  }
}
