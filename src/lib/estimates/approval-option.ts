type Approval = {
  status: string;
  signedAt?: unknown;
  signatureBlobUrl?: string | null;
  approvedAt?: unknown;
  employeeApproval?: unknown;
};

export function approvalLocked(estimate: Approval) {
  return Boolean(estimate.signedAt || estimate.signatureBlobUrl || estimate.approvedAt ||
    estimate.employeeApproval || ["APPROVED", "CONVERTED"].includes(estimate.status));
}

// Legacy estimates without options use their shared line items. Never guess between options.
export function approvedOption(estimate: {selectedOptionId: string | null; options: {id:string}[]}) {
  if (estimate.selectedOptionId) {
    return estimate.options.some(o => o.id === estimate.selectedOptionId) ? estimate.selectedOptionId : undefined;
  }
  return estimate.options.length > 1 ? undefined : estimate.options[0]?.id ?? null;
}
