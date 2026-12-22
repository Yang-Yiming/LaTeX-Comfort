export type CitationCompletion = {
  query: string;
  replaceFrom: number;
  existingKeys: Set<string>;
};

export type CitationRange = {
  command: string;
  key: string;
  start: number;
  end: number;
};

const CITE_COMMAND_RE = /\\([A-Za-z]*cite[A-Za-z]*)\*?/gi;
const CITE_AT_END = /\\([A-Za-z]*cite[A-Za-z]*)\*?\s*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)$/i;
const MULTICITE_AT_END = /\\([A-Za-z]*cites)\*?\s*(?:\([^)]*\)\s*){0,2}(?:(?:\[[^\]]*\]\s*){0,2}\{[^}]*\}\s*)*(?:\[[^\]]*\]\s*){0,2}\{([^}]*)$/i;

function precedingBackslashes(source: string, index: number): number {
  let slashes = 0;
  while (index - 1 - slashes >= 0 && source[index - 1 - slashes] === "\\") {
    slashes += 1;
  }
  return slashes;
}

function isUnescapedPercent(source: string, index: number): boolean {
  return source[index] === "%" && precedingBackslashes(source, index) % 2 === 0;
}

function commentedAt(source: string, offset: number): boolean {
  const lineStart = offset === 0 ? 0 : source.lastIndexOf("\n", offset - 1) + 1;
  for (let index = lineStart; index < offset; index += 1) {
    if (isUnescapedPercent(source, index)) return true;
  }
  return false;
}

function skipSpaceAndComments(source: string, start: number): number {
  let index = start;
  let newlines = 0;
  while (index < source.length) {
    const ch = source[index]!;
    if (ch === " " || ch === "\t" || ch === "\r") {
      index += 1;
      continue;
    }
    if (ch === "\n") {
      newlines += 1;
      if (newlines >= 2) return -1;
      index += 1;
      continue;
    }
    if (ch === "%") {
      while (index < source.length && source[index] !== "\n") index += 1;
      if (index < source.length && source[index] === "\n") index += 1;
      continue;
    }
    break;
  }
  return index;
}

function readBracketGroup(source: string, open: number): number {
  if (source[open] !== "[") return -1;
  let index = open + 1;
  while (index < source.length) {
    const ch = source[index]!;
    if (ch === "%" && isUnescapedPercent(source, index)) {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "]") return index + 1;
    index += 1;
  }
  return -1;
}

function readParenGroup(source: string, open: number): number {
  if (source[open] !== "(") return -1;
  let index = open + 1;
  while (index < source.length) {
    const ch = source[index]!;
    if (ch === "%" && isUnescapedPercent(source, index)) {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === ")") return index + 1;
    index += 1;
  }
  return -1;
}

function readCitationBraceGroup(
  source: string,
  open: number,
  command: string,
): { nextIndex: number; ranges: CitationRange[] } | null {
  if (source[open] !== "{") return null;
  const ranges: CitationRange[] = [];
  let index = open + 1;
  let keyStart = -1;
  let keyEnd = -1;
  let segmented = false;

  const flushKey = () => {
    if (keyStart !== -1 && keyEnd > keyStart && !segmented) {
      const key = source.slice(keyStart, keyEnd);
      if (key !== "*") {
        ranges.push({ command, key, start: keyStart, end: keyEnd });
      }
    }
    keyStart = -1;
    keyEnd = -1;
    segmented = false;
  };

  while (index < source.length) {
    const ch = source[index]!;
    if (ch === "%" && isUnescapedPercent(source, index)) {
      while (index < source.length && source[index] !== "\n") index += 1;
      continue;
    }
    if (ch === "}") {
      flushKey();
      return { nextIndex: index + 1, ranges };
    }
    if (ch === "{") {
      return null;
    }
    if (ch === ",") {
      flushKey();
      index += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      index += 1;
      continue;
    }
    if (keyStart === -1) {
      keyStart = index;
      keyEnd = index + 1;
    } else if (keyEnd === index) {
      keyEnd = index + 1;
    } else {
      segmented = true;
    }
    index += 1;
  }
  return null;
}

export function citationCompletionContext(before: string): CitationCompletion | null {
  const match = CITE_AT_END.exec(before) ?? MULTICITE_AT_END.exec(before);
  if (!match || precedingBackslashes(before, match.index) % 2 === 1 || commentedAt(before, match.index)) {
    return null;
  }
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
      .filter((key) => key && key !== "*"),
  );
  return {
    query,
    replaceFrom: before.length - trimmedStart.length,
    existingKeys,
  };
}

export function citationRanges(source: string): CitationRange[] {
  const ranges: CitationRange[] = [];
  CITE_COMMAND_RE.lastIndex = 0;
  for (let match = CITE_COMMAND_RE.exec(source); match; match = CITE_COMMAND_RE.exec(source)) {
    if (precedingBackslashes(source, match.index) % 2 === 1) continue;
    if (commentedAt(source, match.index)) continue;

    const command = match[1] ?? "";
    const isMultiCite = /cites$/i.test(command);
    let cursor = match.index + match[0].length;

    if (isMultiCite) {
      for (let paren = 0; paren < 2; paren += 1) {
        const next = skipSpaceAndComments(source, cursor);
        if (next === -1 || source[next] !== "(") break;
        const afterParen = readParenGroup(source, next);
        if (afterParen === -1) break;
        cursor = afterParen;
      }
    }

    let groupCount = 0;
    for (;;) {
      let probe = cursor;
      for (let opt = 0; opt < 2; opt += 1) {
        const next = skipSpaceAndComments(source, probe);
        if (next === -1 || source[next] !== "[") break;
        const afterBracket = readBracketGroup(source, next);
        if (afterBracket === -1) {
          probe = -1;
          break;
        }
        probe = afterBracket;
      }
      if (probe === -1) break;

      const openBrace = skipSpaceAndComments(source, probe);
      if (openBrace === -1 || source[openBrace] !== "{") break;

      const group = readCitationBraceGroup(source, openBrace, command);
      if (!group) break;

      ranges.push(...group.ranges);
      cursor = group.nextIndex;
      groupCount += 1;

      if (!isMultiCite) break;
    }

    if (groupCount > 0) {
      CITE_COMMAND_RE.lastIndex = cursor;
    }
  }
  return ranges;
}

export function citationKeyAtPosition(source: string, offset: number): CitationRange | undefined {
  return citationRanges(source).find((range) => offset >= range.start && offset <= range.end);
}

export function citationKeyRenameRanges(source: string, oldKey: string): CitationRange[] {
  const target = oldKey.trim().toLowerCase();
  if (!target) return [];
  return citationRanges(source).filter((range) => range.key.toLowerCase() === target);
}

export function renameCitationKeyInTex(source: string, oldKey: string, newKey: string): string {
  const ranges = citationKeyRenameRanges(source, oldKey);
  if (!ranges.length) return source;
  let updated = source;
  for (let index = ranges.length - 1; index >= 0; index -= 1) {
    const range = ranges[index]!;
    updated = `${updated.slice(0, range.start)}${newKey}${updated.slice(range.end)}`;
  }
  return updated;
}

export type CitationOccurrence = {
  file: string;
  line: number;
  snippet: string;
};

export function citationOccurrences(source: string, file: string): Map<string, CitationOccurrence[]> {
  const occurrences = new Map<string, CitationOccurrence[]>();
  const lines = source.split("\n");
  const starts: number[] = [0];
  for (let index = 0; index < lines.length - 1; index += 1) {
    starts.push(starts[index]! + lines[index]!.length + 1);
  }
  let lineIndex = 0;
  for (const range of citationRanges(source)) {
    if (range.command.toLowerCase() === "nocite") continue;
    while (lineIndex + 1 < starts.length && starts[lineIndex + 1]! <= range.start) {
      lineIndex += 1;
    }
    const rawLine = (lines[lineIndex] ?? "").replace(/\r$/, "").trim();
    const snippet = rawLine.length > 120 ? `${rawLine.slice(0, 117)}...` : rawLine;
    const key = range.key.toLowerCase();
    const list = occurrences.get(key) ?? [];
    list.push({ file, line: lineIndex + 1, snippet });
    occurrences.set(key, list);
  }
  return occurrences;
}

export function citationUseCounts(source: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const range of citationRanges(source)) {
    if (range.command.toLowerCase() === "nocite") continue;
    const key = range.key.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
