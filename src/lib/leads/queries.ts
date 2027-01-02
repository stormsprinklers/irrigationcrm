import { pageWindow } from "@/lib/list-page";
import { AttributionFirstTouchMethod, LeadStatus, Prisma } from "@prisma/client";
import { copyLeadFirstTouchToCustomer, recordTouchEvent } from "@/lib/attribution";
import { parseLeadServiceAddress } from "@/lib/leads/address-from-notes";
import { findCustomerByPhone } from "@/lib/inbox/customer-lookup";
import { normalizePhone } from "@/lib/inbox/phone";
import { prisma } from "@/lib/prisma";
import { addCustomerToPipelineFromLead } from "@/lib/customers/pipeline";
import { GIVING_LEAD_SOURCES, isGivingLeadSource } from "@/lib/leads/categories";
import { websiteFormDetailLines } from "@/lib/leads/form-details";

export const leadInclude = {
  assignedUser: { select: { id: true, name: true, color: true } },
  convertedCustomer: { select: { id: true, name: true } },
} satisfies Prisma.LeadInclude;

type LeadPayload = Prisma.LeadGetPayload<{ include: typeof leadInclude }>;

export function serializeLead(lead: LeadPayload) {
  return {
    id: lead.id,
    name: lead.name,
    phone: lead.phone,
    email: lead.email,
    source: lead.source,
    status: lead.status,
    notes: lead.notes,
    formDetails: websiteFormDetailLines(lead.metadata, lead.source),
    assignedUser: lead.assignedUser,
    convertedCustomer: lead.convertedCustomer,
    attributionSource: lead.attributionSource,
    attributionMedium: lead.attributionMedium,
    attributionCampaign: lead.attributionCampaign,
    attributionContent: lead.attributionContent,
    attributionTerm: lead.attributionTerm,
    gclid: lead.gclid,
    gbraid: lead.gbraid,
    wbraid: lead.wbraid,
    fbc: lead.fbc,
    fbp: lead.fbp,
    metaLeadId: lead.metaLeadId,
    userAgent: lead.userAgent,
    contactedAt: lead.contactedAt?.toISOString() ?? null,
    createdAt: lead.createdAt.toISOString(),
    updatedAt: lead.updatedAt.toISOString(),
  };
}

export async function listLeads(
  companyId: string,
  filters?: { page?: number; search?: string; status?: LeadStatus; category?: "STANDARD" | "GIVING" }
) {
  const category = filters?.category ?? "STANDARD";
  const where: Prisma.LeadWhereInput = {
    companyId,
    // Careers applications live in Hiring, not Customers → Leads
    AND: [
      // Negating a comparison against NULL drops ordinary manually entered leads.
      { OR: [{ externalId: null }, { NOT: { externalId: { startsWith: "careers:" } } }] },
      category === "GIVING"
        ? { source: { in: [...GIVING_LEAD_SOURCES], mode: "insensitive" } }
        : { OR: [
            { source: null },
            { NOT: { source: { in: ["careers", ...GIVING_LEAD_SOURCES], mode: "insensitive" } } },
          ] },
    ],
  };
  if (filters?.status) where.status = filters.status;
  if (filters?.search) {
    where.OR = [
      { name: { contains: filters.search, mode: "insensitive" } },
      { email: { contains: filters.search, mode: "insensitive" } },
      { phone: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  const leads = await prisma.lead.findMany({
    where,
    include: leadInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    ...pageWindow(filters?.page, 200),
  });
  const rows = leads.map(serializeLead);
  return { rows, total: filters?.page ? await prisma.lead.count({ where }) : rows.length };
}

export async function ensureLeadHasContact(
  companyId: string,
  leadId: string,
  options: { markWon?: boolean } = {}
) {
  const lead = await prisma.lead.findFirst({
    where: { id: leadId, companyId },
  });
  if (!lead) return null;
  const givingProgramLead = isGivingLeadSource(lead.source);
  if (lead.convertedCustomerId) {
    if (options.markWon && lead.status !== LeadStatus.WON) {
      await prisma.lead.update({
        where: { id: leadId },
        data: { status: LeadStatus.WON },
      });
    }
    let customer = await prisma.customer.findUnique({ where: { id: lead.convertedCustomerId, companyId } });
    if (customer) {
      if (givingProgramLead) return customer;
      if (customer.givingProgramOnly) {
        customer = await prisma.customer.update({
          where: { id: customer.id },
          data: { givingProgramOnly: false, pipelineRemovedAt: null },
        });
      }
      await addCustomerToPipelineFromLead({
        companyId,
        customerId: customer.id,
        lead,
      }).catch(() => console.error("Lead pipeline update failed"));
    }
    return customer;
  }

  const serviceAddress = parseLeadServiceAddress(lead.notes, lead.metadata);
  const phone = lead.phone?.trim() ? normalizePhone(lead.phone) : null;
  const email = lead.email?.trim().toLowerCase() || null;

  let existing = phone ? await findCustomerByPhone(companyId, phone) : null;
  if (!existing && email) {
    const primaryEmailMatch = await prisma.customer.findFirst({
      where: { companyId, email: { equals: email, mode: "insensitive" } },
      select: { id: true, name: true, phone: true, email: true, doNotService: true },
    });
    const secondaryEmailMatch = primaryEmailMatch
      ? null
      : await prisma.customerEmail.findFirst({
          where: { companyId, email: { equals: email, mode: "insensitive" } },
          include: {
            customer: {
              select: { id: true, name: true, phone: true, email: true, doNotService: true },
            },
          },
        });
    existing = primaryEmailMatch ?? secondaryEmailMatch?.customer ?? null;
  }

  const customer = await prisma.$transaction(async (tx) => {
    const claimed = await tx.lead.updateMany({
      where: { id: leadId, companyId, convertedCustomerId: null },
      data: { convertedCustomerId: null },
    });
    if (!claimed.count) return null;
    const contact = existing
      ? await tx.customer.update({
          where: { id: existing.id, companyId },
          data: {
            ...(!existing.phone && phone ? { phone } : {}),
            ...(!existing.email && email ? { email } : {}),
            ...(!givingProgramLead ? { givingProgramOnly: false, pipelineRemovedAt: null } : {}),
          },
        })
      : await tx.customer.create({
          data: {
            companyId,
            name: lead.name,
            phone,
            email,
            leadSource: lead.source,
            address: serviceAddress.address,
            city: serviceAddress.city,
            state: serviceAddress.state,
            zip: serviceAddress.zip,
            givingProgramOnly: givingProgramLead,
          },
        });
    if (serviceAddress.address) {
      const existingProperty = await tx.customerProperty.findFirst({
        where: {
          companyId,
          customerId: contact.id,
          address: { equals: serviceAddress.address, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (!existingProperty) {
        await tx.customerProperty.create({
          data: {
            companyId,
            customerId: contact.id,
            name: "Primary",
            address: serviceAddress.address,
            city: serviceAddress.city,
            state: serviceAddress.state,
            zip: serviceAddress.zip,
            isPrimary: !existing,
          },
        });
      }
    }
    await tx.lead.update({
      where: { id: leadId },
      data: {
        convertedCustomerId: contact.id,
        ...(options.markWon ? { status: LeadStatus.WON } : {}),
      },
    });
    return contact;
  });

  if (!customer) {
    const linked = await prisma.lead.findFirst({ where: { id: leadId, companyId }, select: { convertedCustomerId: true } });
    return linked?.convertedCustomerId
      ? prisma.customer.findFirst({ where: { id: linked.convertedCustomerId, companyId } }) : null;
  }
  await copyLeadFirstTouchToCustomer(leadId, customer.id).catch(() => console.error("Lead attribution failed"));
  if (givingProgramLead) return customer;
  await addCustomerToPipelineFromLead({
    companyId,
    customerId: customer.id,
    lead,
  }).catch(() => console.error("Lead pipeline update failed"));
  return customer;
}

export async function convertLeadToCustomer(companyId: string, leadId: string) {
  const lead = await prisma.lead.findFirst({ where: { id: leadId, companyId } });
  if (!lead) return null;

  const customer = await ensureLeadHasContact(companyId, leadId, { markWon: true });
  if (!customer) return null;

  recordTouchEvent({
    companyId,
    leadId,
    customerId: customer.id,
    eventType: "LEAD_CONVERT",
    method: AttributionFirstTouchMethod.FORM,
    attribution: {
      leadSource: lead.source,
      formSource: lead.source,
      source: lead.attributionSource,
      medium: lead.attributionMedium,
      campaign: lead.attributionCampaign,
      term: lead.attributionTerm,
      content: lead.attributionContent,
      gclid: lead.gclid,
      fbclid: lead.fbclid,
      msclkid: lead.msclkid,
    },
    phone: lead.phone,
    stampFirstTouch: false,
    metadata: { fromLeadId: leadId },
  }).catch(() => {});

  const { onReferralLeadConverted } = await import("@/lib/referrals/conversion");
  await onReferralLeadConverted({ companyId, leadId, customerId: customer.id }).catch(() => {});

  return customer;
}
