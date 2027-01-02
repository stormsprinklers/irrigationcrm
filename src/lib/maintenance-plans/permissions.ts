import type { UserRole } from "@prisma/client";

export function canViewMaintenancePlans(role: UserRole) {
  return (
    role === "CSR" ||
    role === "MANAGER" ||
    role === "ADMIN" ||
    role === "SALES" ||
    role === "MARKETER"
  );
}

// Customer reads and technician checkout are scoped separately from office administration.
export function canReadCustomerPlans(role: string) {
  return role === "TECH" || canViewMaintenancePlans(role as UserRole);
}

export function canManageTemplates(role: UserRole) {
  return role === "MANAGER" || role === "ADMIN";
}

export function canManageEnrollments(role: UserRole) {
  return (
    role === "CSR" ||
    role === "MANAGER" ||
    role === "ADMIN" ||
    role === "SALES"
  );
}

export function canRefundPlanCharges(role: UserRole) {
  return role === "MANAGER" || role === "ADMIN";
}
