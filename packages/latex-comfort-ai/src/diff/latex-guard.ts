import type { EditMode, Hunk } from "@latex-comfort/shared";

export type ProtectedSpan = {
  from: number;
  to: number;
  reason: string;
};

const SPAN_RULES: Array<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|(?<!\\)\$(?:\\.|[^$\n])+(?<!\\)\$/g,
    reason: "Touches math expression",
  },
  {
    pattern: /\\[A-Za-z]*cite[A-Za-z]*\*?(?:\[[^\]]*\])*\{[^}]*\}/gi,
    reason: "Touches citation command",
  },
  {
    pattern: /\\(?:label|[A-Za-z]*ref\*?)(?:\[[^\]]*\])?\{[^}]*\}/gi,
    reason: "Touches label or cross-reference",
  },
  {
    pattern: /\\(?:begin|end)\{[^}]*\}/g,
    reason: "Touches LaTeX environment",
  },
  {
    pattern: /(?<!\\)%[^\n]*/g,
    reason: "Touches LaTeX comment",
  },
];

const PROTECTED_COMMAND_IN_TEXT =
  /\\(?:[A-Za-z]*cite[A-Za-z]*|label|[A-Za-z]*ref|begin|end)\b|(?<!\\)\$/i;

export function protectedLatexSpans(source: string): ProtectedSpan[] {
  const spans: ProtectedSpan[] = [];
  for (const rule of SPAN_RULES) {
    rule.pattern.lastIndex = 0;
    for (let match = rule.pattern.exec(source); match; match = rule.pattern.exec(source)) {
      spans.push({
        from: match.index,
        to: match.index + match[0].length,
        reason: rule.reason,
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
): { hunks: Hunk[]; defaultSelectedIds: Set<number> } {
  if (mode === "rewrite") {
    return {
      hunks: hunks.map((hunk) => ({ ...hunk })),
      defaultSelectedIds: new Set(hunks.map((hunk) => hunk.id)),
    };
  }

  const spans = protectedLatexSpans(original);
  const defaultSelectedIds = new Set<number>();
  const guarded = hunks.map((hunk): Hunk => {
    const matchingSpan = spans.find((span) => overlapsSpan(hunk, span));
    const deleted = original.slice(hunk.from, hunk.to);
    const touchesProtectedTokens =
      PROTECTED_COMMAND_IN_TEXT.test(deleted) ||
      PROTECTED_COMMAND_IN_TEXT.test(hunk.insert);

    const heldReason =
      matchingSpan?.reason ??
      (touchesProtectedTokens ? "Alters protected LaTeX command or math delimiter" : undefined);

    if (heldReason) {
      return { ...hunk, heldReason };
    }
    defaultSelectedIds.add(hunk.id);
    return { ...hunk };
  });

  return { hunks: guarded, defaultSelectedIds };
}
