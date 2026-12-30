export type EstimateOptionDTO = {
  id: string;
  letter: string | null;
  label: string;
  description: string | null;
  internalNotes: string | null;
  photoUrl: string | null;
  photoAssetId: string | null;
  declinedAt: string | null;
  sortOrder: number;
  subtotal: number;
  discountTotal: number;
  total: number;
  displayNumber: string;
};

export type EstimateDTO = {
  id: string;
  estimateNumber: string | null;
  publicToken: string;
  /** Absolute customer portal URL on the company's configured public domain. */
  portalPath: string | null;
  /** Short-lived staff-only customer-view preview URL, including draft estimates. */
  staffPreviewPath: string | null;
  status: string;
  expiresAt: string | null;
  depositRequired: boolean;
  depositType: string | null;
  depositAmount: number | null;
  depositThreshold: number;
  signatureBlobUrl: string | null;
  signedAt: string | null;
  approvedAt: string | null;
  employeeApproval?: { employeeId: string; employeeName: string; approvedAt: string } | null;
  sentAt: string | null;
  sentBy: { id: string; name: string; firstName: string; lastName: string } | null;
  selectedOptionId: string | null;
  subtotal: number;
  discountTotal: number;
  total: number;
  createdAt: string;
  updatedAt: string;
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    doNotService: boolean;
  };
  property: { id: string; name: string; address: string | null; city: string | null; state: string | null; zip: string | null } | null;
  visit: { id: string; title: string; startAt: string } | null;
  options: EstimateOptionDTO[];
  lineItems: Array<{
    sku?:string; imageUrl?:string;
    id: string;
    optionId: string | null;
    name: string;
    description: string | null;
    quantity: number;
    unitPrice: number;
    unit: string;
    itemType: string | null;
    total: number;
    sortOrder: number;
    priceBookItemId: string | null;
  }>;
  discounts: Array<{
    id: string;
    optionId: string | null;
    label: string | null;
    type: "PERCENT" | "FIXED";
    amount: number;
  }>;
  notes: Array<{
    id: string;
    body: string;
    createdAt: string;
    author: { id: string; name: string } | null;
  }>;
  attachments: Array<{
    id: string;
    blobUrl: string;
    fileName: string;
    mimeType: string;
    createdAt: string;
  }>;
  designProjectId?: string | null;
  designVersionId?: string | null;
  designExportMetadata?: Record<string, unknown> | null;
  estimatedManHours?: number | null;
  installDurationDays?: number | null;
  needsScheduling?: boolean;
  designInternalBom?: unknown;
  premiumOptionTotal?: number | null;
  selectedQuoteTier?: string | null;
  financingUrl?: string | null;
};

export type EstimateListItem = Pick<
  EstimateDTO,
  "id" | "estimateNumber" | "status" | "total" | "createdAt" | "expiresAt" | "customer" | "visit"
> & {
  optionCount: number;
  displayNumber: string | null;
};
