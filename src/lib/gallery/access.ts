import type { SessionUser } from "@/lib/api-auth";
import { isFieldRole } from "@/lib/employees";
import { fieldVisitAssigneeWhere } from "@/lib/field/access";

export async function galleryVisitScope(user: SessionUser) {
  return isFieldRole(user.role)
    ? fieldVisitAssigneeWhere(user.companyId, user.id)
    : { companyId: user.companyId };
}
