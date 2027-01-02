import type { TechAssistOptionMatch } from "@/lib/storm-ai/tech-assist";

export type EditorNodeType = "DIAGNOSTIC" | "RESOLUTION";

export type EditorMatchCondition = {
  id: string;
  match: TechAssistOptionMatch;
  /** Free-text phrase for label matching (used by OR alternatives). */
  label: string;
  value: string;
  min: string;
  max: string;
};

export type EditorOption = {
  id: string;
  label: string;
  match: TechAssistOptionMatch;
  value: string;
  min: string;
  max: string;
  anyOf: EditorMatchCondition[];
  nextNodeId: string;
};

export type EditorNode = {
  id: string;
  type: EditorNodeType;
  title: string;
  /** Test / question for diagnostics; resolution instructions for resolutions */
  body: string;
  tips: string;
  options: EditorOption[];
  sortOrder: number;
};

export function newId() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) return crypto.randomUUID();
  return `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function emptyDiagnostic(sortOrder = 0): EditorNode {
  return {
    id: newId(),
    type: "DIAGNOSTIC",
    title: "Diagnostic",
    body: "",
    tips: "",
    options: [],
    sortOrder,
  };
}

export function emptyResolution(sortOrder = 0): EditorNode {
  return {
    id: newId(),
    type: "RESOLUTION",
    title: "Resolution",
    body: "",
    tips: "",
    options: [],
    sortOrder,
  };
}

export function emptyCondition(partial?: Partial<EditorMatchCondition>): EditorMatchCondition {
  return {
    id: newId(),
    match: "label",
    label: "",
    value: "",
    min: "",
    max: "",
    ...partial,
  };
}

export function emptyOption(partial?: Partial<EditorOption>): EditorOption {
  return {
    id: newId(),
    label: "",
    match: "label",
    value: "",
    min: "",
    max: "",
    anyOf: [],
    nextNodeId: "",
    ...partial,
  };
}

function parseStoredAnyOf(raw: unknown): EditorMatchCondition[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => {
    const alt = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    return emptyCondition({
      id: String(alt.id ?? newId()),
      match: (alt.match as TechAssistOptionMatch) || "label",
      label: String(alt.label ?? ""),
      value: alt.value != null ? String(alt.value) : "",
      min: alt.min != null ? String(alt.min) : "",
      max: alt.max != null ? String(alt.max) : "",
    });
  });
}

function serializeMatchValue(value: string) {
  if (value === "") return undefined;
  return Number.isNaN(Number(value)) ? value : Number(value);
}

function serializeMatchNumber(value: string) {
  if (value === "") return undefined;
  const num = Number(value);
  return Number.isNaN(num) ? undefined : num;
}

/** Migrate legacy BRANCH nodes into the preceding DIAGNOSTIC's options. */
export function migrateLegacyNodes(
  raw: Array<{
    id: string;
    type: string;
    title: string;
    body: string;
    sortOrder: number;
    config?: Record<string, unknown>;
  }>
): EditorNode[] {
  const sorted = [...raw].sort((a, b) => a.sortOrder - b.sortOrder);
  const result: EditorNode[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const node = sorted[i]!;
    if (node.type === "BRANCH") continue;

    const config = node.config && typeof node.config === "object" ? node.config : {};
    let options: EditorOption[] = [];

    if (Array.isArray(config.options) && config.options.length > 0) {
      options = config.options.map((opt: Record<string, unknown>) => ({
        id: String(opt.id ?? newId()),
        label: String(opt.label ?? ""),
        match: (opt.match as TechAssistOptionMatch) || "label",
        value: opt.value != null ? String(opt.value) : "",
        min: opt.min != null ? String(opt.min) : "",
        max: opt.max != null ? String(opt.max) : "",
        anyOf: parseStoredAnyOf(opt.anyOf),
        nextNodeId: String(opt.nextNodeId ?? ""),
      }));
    } else {
      const next = sorted[i + 1];
      if (next?.type === "BRANCH") {
        const branchConfig =
          next.config && typeof next.config === "object" ? next.config : {};
        const rules = Array.isArray(branchConfig.rules) ? branchConfig.rules : [];
        options = rules.map((rule: Record<string, unknown>) => {
          const op = String(rule.op ?? "eq");
          const match = (["lt", "gt", "lte", "gte", "between", "eq"].includes(op)
            ? op
            : "label") as TechAssistOptionMatch;
          let label = "";
          if (op === "between") label = `${rule.min ?? ""}–${rule.max ?? ""}`;
          else if (op === "lt") label = `< ${rule.value ?? ""}`;
          else if (op === "gt") label = `> ${rule.value ?? ""}`;
          else if (op === "lte") label = `≤ ${rule.value ?? ""}`;
          else if (op === "gte") label = `≥ ${rule.value ?? ""}`;
          else if (op === "in" && Array.isArray(rule.values)) {
            label = rule.values.map(String).join(" / ");
          } else label = String(rule.value ?? "Option");
          return emptyOption({
            label,
            match: op === "in" ? "label" : match,
            value: rule.value != null ? String(rule.value) : "",
            min: rule.min != null ? String(rule.min) : "",
            max: rule.max != null ? String(rule.max) : "",
            nextNodeId: String(rule.nextNodeId ?? ""),
          });
        });
      } else if (node.type === "DIAGNOSTIC" && config.inputType === "yes_no") {
        options = [
          emptyOption({ label: "Yes", match: "yes" }),
          emptyOption({ label: "No", match: "no" }),
        ];
      } else if (
        node.type === "DIAGNOSTIC" &&
        Array.isArray(config.choices) &&
        config.choices.length
      ) {
        options = config.choices.map((c: unknown) =>
          emptyOption({ label: String(c), match: "label" })
        );
      }
    }

    result.push({
      id: node.id,
      type: node.type === "RESOLUTION" ? "RESOLUTION" : "DIAGNOSTIC",
      title: node.title,
      body: node.body ?? "",
      tips: String(config.tips ?? ""),
      options,
      sortOrder: node.sortOrder ?? result.length,
    });
  }

  return result;
}

export function nodesToSavePayload(nodes: EditorNode[], entryNodeId: string | null) {
  return {
    entryNodeId: entryNodeId || nodes[0]?.id || null,
    nodes: nodes.map((node, index) => ({
      id: node.id,
      type: node.type,
      title: node.title,
      body: node.body,
      sortOrder: index,
      config:
        node.type === "DIAGNOSTIC"
          ? {
              tips: node.tips.trim() || undefined,
              options: node.options.map((option) => ({
                id: option.id,
                label: option.label.trim() || "Option",
                match: option.match,
                value: serializeMatchValue(option.value),
                min: serializeMatchNumber(option.min),
                max: serializeMatchNumber(option.max),
                anyOf:
                  option.anyOf.length > 0
                    ? option.anyOf.map((alt) => ({
                        id: alt.id,
                        match: alt.match,
                        label: alt.label.trim() || undefined,
                        value: serializeMatchValue(alt.value),
                        min: serializeMatchNumber(alt.min),
                        max: serializeMatchNumber(alt.max),
                      }))
                    : undefined,
                nextNodeId: option.nextNodeId || null,
              })),
            }
          : {},
    })),
  };
}
