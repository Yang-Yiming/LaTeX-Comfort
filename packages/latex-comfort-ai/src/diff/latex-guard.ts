import type { EditMode, Hunk } from "@latex-comfort/shared";

export type ProtectedSpan = {
  from: number;
  to: number;
  reason: string;
};

export interface LatexGuardOptions {
  customMacros?: readonly string[];
}

const LATEX_LANGUAGE_IDS = new Set(["latex", "tex", "latex-expl3"]);

export function isLatexLanguageId(languageId: string): boolean {
  return LATEX_LANGUAGE_IDS.has(languageId);
}

const UNESCAPED_COMMENT_PATTERN = /((?:^|[^\\])(?:\\\\)*)%[^\r\n]*/g;

const DOCUMENT_CLASS_PATTERN =
  /(?<=(?:^|[^\\])(?:\\\\)*)\\documentclass(?![A-Za-z@])/;

const MACRO_DEFINITION_PATTERNS: readonly RegExp[] = [
  /(?<=(?:^|[^\\])(?:\\\\)*)\\(?:(?:re)?new|provide)command\*?(?:\s*\{\s*(\\[A-Za-z@]+)\s*\}|\s*(\\[A-Za-z@]+))/g,
  /(?<=(?:^|[^\\])(?:\\\\)*)\\DeclareMathOperator\*?(?:\s*\{\s*(\\[A-Za-z@]+)\s*\}|\s*(\\[A-Za-z@]+))/g,
  /(?<=(?:^|[^\\])(?:\\\\)*)\\(?:[gex]?def)(?![A-Za-z@])\s*(\\[A-Za-z@]+)/g,
  /(?<=(?:^|[^\\])(?:\\\\)*)\\(?:New|Renew|Provide|Declare)(?:Expandable)?DocumentCommand(?:\s*\{\s*(\\[A-Za-z@]+)\s*\}|\s*(\\[A-Za-z@]+))/g,
  /(?<=(?:^|[^\\])(?:\\\\)*)\\DeclareRobustCommand\*?(?:\s*\{\s*(\\[A-Za-z@]+)\s*\}|\s*(\\[A-Za-z@]+))/g,
  /(?<=(?:^|[^\\])(?:\\\\)*)\\DeclarePairedDelimiter(?:X(?:PP)?)?\*?(?:\s*\{\s*(\\[A-Za-z@]+)\s*\}|\s*(\\[A-Za-z@]+))/g,
];

const SPAN_RULES: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern:
      /(?<=(?:^|[^\\])(?:\\\\)*)\$\$[\s\S]*?(?<=(?:^|[^\\])(?:\\\\)*)\$\$|(?<=(?:^|[^\\])(?:\\\\)*)\\\[[\s\S]*?(?<=(?:^|[^\\])(?:\\\\)*)\\\]|(?<=(?:^|[^\\])(?:\\\\)*)\\\([\s\S]*?(?<=(?:^|[^\\])(?:\\\\)*)\\\)|(?<=(?:^|[^\\])(?:\\\\)*)\$(?:\\.|[^$\\\n])+\$/g,
    reason: "Touches math expression",
  },
  {
    pattern:
      /(?<=(?:^|[^\\])(?:\\\\)*)\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{[^}]*\}/gi,
    reason: "Touches citation command",
  },
  {
    pattern:
      /(?<=(?:^|[^\\])(?:\\\\)*)\\(?:label|[A-Za-z]*ref\*?)(?:\[[^\]]*\])?\{[^}]*\}/gi,
    reason: "Touches label or cross-reference",
  },
  {
    pattern: /(?<=(?:^|[^\\])(?:\\\\)*)\\(?:begin|end)\{[^}]*\}/g,
    reason: "Touches LaTeX environment",
  },
  {
    pattern: /(?<=(?:^|[^\\])(?:\\\\)*)%[^\n]*/g,
    reason: "Touches LaTeX comment",
  },
];

const PROTECTED_COMMAND_IN_TEXT =
  /(?<=(?:^|[^\\])(?:\\\\)*)(?:\\(?:[A-Za-z]*cite[A-Za-z]*|label|[A-Za-z]*ref|begin|end)\b|\\[()[\]]|\$)/i;

const CUSTOM_MACRO_REASON = "Touches custom LaTeX macro";

export function stripLatexComments(source: string): string {
  return source.replace(UNESCAPED_COMMENT_PATTERN, "$1");
}

export function hasDocumentClass(source: string): boolean {
  return DOCUMENT_CLASS_PATTERN.test(stripLatexComments(source));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sortMacrosLongestFirst(macros: Iterable<string>): string[] {
  return [...macros].sort(
    (a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/** Extracts deduplicated custom LaTeX macro names sorted longest-first. */
export function extractCustomMacros(source: string): string[] {
  const stripped = stripLatexComments(source);
  const macros = new Set<string>();
  for (const pattern of MACRO_DEFINITION_PATTERNS) {
    pattern.lastIndex = 0;
    for (
      let match = pattern.exec(stripped);
      match;
      match = pattern.exec(stripped)
    ) {
      const macro = match[1] ?? match[2];
      if (macro) macros.add(macro);
    }
  }
  return sortMacrosLongestFirst(macros);
}

export function extractCustomMacrosFromSources(
  sources: readonly string[],
): string[] {
  const macros = new Set<string>();
  for (const source of sources) {
    for (const macro of extractCustomMacros(source)) {
      macros.add(macro);
    }
  }
  return sortMacrosLongestFirst(macros);
}

function normalizeCustomMacros(customMacros?: readonly string[]): string[] {
  if (!customMacros?.length) return [];
  const valid = new Set<string>();
  for (const raw of customMacros) {
    const trimmed = raw.trim();
    if (/^\\[A-Za-z@]+$/.test(trimmed)) {
      valid.add(trimmed);
    }
  }
  return sortMacrosLongestFirst(valid);
}

function buildCustomMacroPattern(
  customMacros: readonly string[] | undefined,
  flags: "" | "g",
): RegExp | null {
  const normalized = normalizeCustomMacros(customMacros);
  if (!normalized.length) return null;
  const alternatives = normalized.map(escapeRegExp).join("|");
  return new RegExp(
    `(?<=(?:^|[^\\\\])(?:\\\\\\\\)*)(?:${alternatives})(?![A-Za-z@])`,
    flags,
  );
}

export function protectedLatexSpans(
  source: string,
  options?: LatexGuardOptions,
): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  for (const rule of SPAN_RULES) {
    rule.pattern.lastIndex = 0;
    for (
      let match = rule.pattern.exec(source);
      match;
      match = rule.pattern.exec(source)
    ) {
      spans.push({
        from: match.index,
        to: match.index + match[0].length,
        reason: rule.reason,
      });
    }
  }

  const customMacroPattern = buildCustomMacroPattern(options?.customMacros, "g");
  if (customMacroPattern) {
    for (
      let match = customMacroPattern.exec(source);
      match;
      match = customMacroPattern.exec(source)
    ) {
      spans.push({
        from: match.index,
        to: match.index + match[0].length,
        reason: CUSTOM_MACRO_REASON,
      });
    }
  }

  return spans.sort((a, b) => a.from - b.from || a.to - b.to);
}

function overlapsSpan(hunk: Hunk, span: ProtectedSpan): boolean {
  if (hunk.from === hunk.to) {
    return hunk.from > span.from && hunk.from < span.to;
  }
  return hunk.from < span.to && hunk.to > span.from;
}

export function guardLatexHunks(
  original: string,
  hunks: readonly Hunk[],
  mode: EditMode,
  options?: LatexGuardOptions,
): { hunks: Hunk[]; defaultSelectedIds: Set<number> } {
  if (mode === "rewrite") {
    return {
      hunks: hunks.map((hunk) => ({ ...hunk })),
      defaultSelectedIds: new Set(hunks.map((hunk) => hunk.id)),
    };
  }

  const spans = protectedLatexSpans(original, options);
  const customMacroTestPattern = buildCustomMacroPattern(
    options?.customMacros,
    "",
  );
  const defaultSelectedIds = new Set<number>();
  const guarded = hunks.map((hunk): Hunk => {
    const matchingSpan = spans.find((span) => overlapsSpan(hunk, span));
    const deleted = original.slice(hunk.from, hunk.to);
    const touchesCustomMacro =
      customMacroTestPattern !== null &&
      (customMacroTestPattern.test(deleted) ||
        customMacroTestPattern.test(hunk.insert));
    const touchesProtectedTokens =
      PROTECTED_COMMAND_IN_TEXT.test(deleted) ||
      PROTECTED_COMMAND_IN_TEXT.test(hunk.insert);

    const heldReason =
      matchingSpan?.reason ??
      (touchesCustomMacro
        ? CUSTOM_MACRO_REASON
        : touchesProtectedTokens
          ? "Alters protected LaTeX command or math delimiter"
          : undefined);

    if (heldReason) {
      return { ...hunk, heldReason };
    }
    defaultSelectedIds.add(hunk.id);
    return { ...hunk };
  });

  return { hunks: guarded, defaultSelectedIds };
}
