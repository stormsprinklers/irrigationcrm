import { UserRole } from "@prisma/client";
import type { ApplicantStage, ApplicantStageSource } from "@prisma/client";

export function canAccessHiring(role: string | null | undefined) {
  return role === UserRole.ADMIN || role === UserRole.MANAGER;
}

export function stageFromAiScore(score: number | null | undefined): ApplicantStage {
  if (score == null || !Number.isFinite(score)) return "MAYBE";
  // A person must decide whether to reject an applicant.
  if (score >= 10) return "GOOD_FIT";
  return "MAYBE";
}

export function stageNeedsBookingInvite(stage: ApplicantStage) {
  return stage === "MAYBE" || stage === "GOOD_FIT";
}

export function applicantQualifiesForBookingInvite(
  stage: ApplicantStage,
  score: number | null | undefined,
  stageSource: ApplicantStageSource
) {
  return (
    stageNeedsBookingInvite(stage) &&
    (stageSource === "MANUAL" ||
      (typeof score === "number" && Number.isFinite(score) && score >= 6))
  );
}

export function stageLabel(stage: ApplicantStage) {
  switch (stage) {
    case "REJECTED":
      return "Rejected";
    case "MAYBE":
      return "Maybe";
    case "GOOD_FIT":
      return "Good fit";
    default:
      return stage;
  }
}
