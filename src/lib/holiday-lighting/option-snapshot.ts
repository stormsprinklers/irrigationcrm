import type { HolidayMeasurements, HolidayQuoteDesignOption, HolidayQuoteSelections } from "./types";

function optionVisualFingerprint(
  selections: Pick<HolidayQuoteSelections, "defaultLightStyleKey" | "defaultColorPattern" | "installKind">
) {
  return JSON.stringify({
    defaultLightStyleKey: selections.defaultLightStyleKey,
    defaultColorPattern: selections.defaultColorPattern,
    installKind: selections.installKind,
  });
}

export function optionSnapshot(
  base: HolidayQuoteDesignOption[],
  optionId: string,
  nextMeasurements: HolidayMeasurements,
  nextSelections: HolidayQuoteSelections
): HolidayQuoteDesignOption[] {
  return base.map(option => {
    if (option.id !== optionId) return option;
    // Only painted design changes invalidate the existing image.
    const visualChanged = optionVisualFingerprint(option.selections) !== optionVisualFingerprint(nextSelections);
    return {
      ...option,
      previewImageUrl: visualChanged ? undefined : option.previewImageUrl,
      measurements: structuredClone(nextMeasurements),
      selections: {
        defaultLightStyleKey: nextSelections.defaultLightStyleKey,
        installKind: nextSelections.installKind,
        billingMode: nextSelections.billingMode ?? "standard",
        pricingMode: nextSelections.pricingMode ?? "buy",
        defaultColorPattern: nextSelections.defaultColorPattern,
        strandColor: nextSelections.strandColor,
        notes: nextSelections.notes,
        completedSteps: nextSelections.completedSteps,
        optionAdjustments: nextSelections.optionAdjustments,
        reinstallPrice: nextSelections.reinstallPrice,
        customServices: nextSelections.customServices,
        leaseContractYears: nextSelections.leaseContractYears,
      },
    };
  });
}
