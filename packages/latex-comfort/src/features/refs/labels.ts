export type LabelRecord = {
  key: string;
  file: string;
  line: number;
  preview?: string;
};

export type RefCompletionContext = {
  query: string;
  replaceFrom: number;
  existingKeys: Set<string>;
};

const REF_AT_END = /\\([A-Za-z]*ref)\*?(?:\[[^\]]*\]\s*)*\{([^}]*)$/i;
const LABEL_GLOBAL = /\\label(?:\[[^\]]*\])?\{([^}]*)\}/g;

function isCommentedAt(source: string, offset: number): boolean {
  const lineStart = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const prefix = source.slice(lineStart, offset);
  for (let index = 0; index < prefix.length; index += 1) {
    if (prefix[index] !== "%") continue;
    let slashes = 0;
    while (prefix[index - 1 - slashes] === "\\") slashes += 1;
    if (slashes % 2 === 0) return true;
  }
  return false;
}

/**
 * Extracts `\ref{...}` completion context from the text on the current line before the cursor.
 */
export function refCompletionContext(before: string): RefCompletionContext | null {
  const match = REF_AT_END.exec(before);
  if (!match || isCommentedAt(before, match.index)) return null;
  if (match[1]?.toLowerCase() === "href") return null;

  const content = match[2] ?? "";
  const comma = content.lastIndexOf(",");
  const segmentStart = comma + 1;
  const raw = content.slice(segmentStart);
  const trimmedStart = raw.trimStart();
  const query = trimmedStart.trim();
  const existingKeys = new Set(
    content
      .slice(0, segmentStart)
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean),
  );

  return {
    query,
    replaceFrom: before.length - trimmedStart.length,
    existingKeys,
  };
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function linePreviewAt(source: string, offset: number): string | undefined {
  const start = source.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
  const nextNewline = source.indexOf("\n", offset);
  const end = nextNewline === -1 ? source.length : nextNewline;
  const line = source.slice(start, end).trim();
  if (!line) return undefined;
  return line.length > 120 ? `${line.slice(0, 117)}...` : line;
}

/**
 * Extracts all non-commented `\label{...}` declarations from a LaTeX source string.
 */
export function extractLabels(source: string, file: string): LabelRecord[] {
  const records: LabelRecord[] = [];
  LABEL_GLOBAL.lastIndex = 0;

  for (let match = LABEL_GLOBAL.exec(source); match; match = LABEL_GLOBAL.exec(source)) {
    if (isCommentedAt(source, match.index)) continue;
    const key = (match[1] ?? "").trim();
    if (!key) continue;
    records.push({
      key,
      file,
      line: lineNumberAt(source, match.index),
      preview: linePreviewAt(source, match.index),
    });
  }

  return records;
}

/**
 * Deduplicates label records by key (keeping the first occurrence) and sorts alphabetically.
 */
export function dedupeLabels(records: readonly LabelRecord[]): LabelRecord[] {
  const byKey = new Map<string, LabelRecord>();
  for (const record of records) {
    if (!byKey.has(record.key)) {
      byKey.set(record.key, record);
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}
