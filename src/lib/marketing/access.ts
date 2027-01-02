import { canViewMarketing } from "@/lib/settings/access";

export function canManageCampaigns(role: string) {
  return ["ADMIN", "MANAGER", "SALES", "MARKETER", "SOCIAL_MEDIA_MANAGER"].includes(role) && canViewMarketing(role);
}
