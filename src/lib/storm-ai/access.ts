export function hasStormAiAccess(role?: string | null) {
  return !!role && ["ADMIN", "MANAGER", "CSR", "TECH", "INSTALLER"].includes(role);
}
