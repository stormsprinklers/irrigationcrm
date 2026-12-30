import { prisma } from "@/lib/prisma";
import { portalCompanySelect, type PortalCompany } from "./company";
import { portalFeatureEnabled } from "./permissions";
import { activePublicCapability } from "@/lib/security/public-capability";

const estimateLineItemsInclude = {
  customer: {
    select: {
      estimateVslViewedAt: true,
      name: true,
      email: true,
      phone: true,
      address: true,
      city: true,
      state: true,
      zip: true,
    },
  },
  property: {
    select: { address: true, city: true, state: true, zip: true },
  },
  lineItems: {
    orderBy: { sortOrder: "asc" as const },
    include: { priceBookItem: { select: { type: true, sku:true, imageUrl:true } } },
  },
  options: { orderBy: { sortOrder: "asc" as const } },
  discounts: true,
  visit: {
    select: {
      id: true,
      title: true,
      startAt: true,
      endAt: true,
      assignedUser: { select: { name: true, photoUrl: true, title: true } },
    },
  },
};

/**
 * Resolve a customer estimate by public token for unauthenticated link access
 * (SMS / email estimate links). Token is a secret cuid in the URL.
 */
export async function findEstimateByPublicToken(token: string) {
  const estimate = await prisma.estimate.findFirst({
    where: {
      ...activePublicCapability(token),
      status: { not: "DRAFT" },
      company: { portalEnabled: true },
    },
    include: {
      ...estimateLineItemsInclude,
      company: { select: portalCompanySelect },
    },
  });
  if (!estimate) return null;
  if (!portalFeatureEnabled(estimate.company, "estimates")) return null;
  return estimate;
}

/** Staff-only customer-view preview, including estimates that are still drafts. */
export async function findEstimateForStaffPreview(companyId: string, idOrToken: string) {
  return prisma.estimate.findFirst({
    where: {
      companyId,
      OR: [{ id: idOrToken }, { publicToken: idOrToken }],
    },
    include: {
      ...estimateLineItemsInclude,
      company: { select: portalCompanySelect },
    },
  });
}

export function portalCompanyPayload(company: PortalCompany) {
  return {
    name: company.name,
    phone: company.phone,
    supportEmail: company.supportEmail || company.sendgridFrom,
    emailLogoUrl: company.emailLogoUrl,
    estimateWarrantyText: company.estimateWarrantyText ?? null,
    financingUrl: company.estimateFinancingUrl ?? null,
    termsOfServiceUrl: company.termsOfServiceUrl ?? null,
    privacyPolicyUrl: company.privacyPolicyUrl ?? null,
    features: {
      jobs: portalFeatureEnabled(company, "jobs"),
      invoices: portalFeatureEnabled(company, "invoices"),
      estimates: portalFeatureEnabled(company, "estimates"),
      maintenance: portalFeatureEnabled(company, "maintenance"),
      checklists: portalFeatureEnabled(company, "checklists"),
      irrigation: portalFeatureEnabled(company, "irrigation"),
      rachio: portalFeatureEnabled(company, "rachio"),
      offers: portalFeatureEnabled(company, "offers"),
      referrals: portalFeatureEnabled(company, "referrals"),
      allowSchedule: company.portalAllowSchedule,
      rachioAllowRun:
        portalFeatureEnabled(company, "rachio") && company.portalRachioAllowRun,
    },
  };
}
