import { escapeSnippetText } from "../snippets/escape";

function isMarkdownSeparator(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells = trimmed.split("|").map((cell) => cell.trim());
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseMarkdownTable(lines: readonly string[]): string[][] {
  const rows: string[][] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim();
    if (!line || !line.includes("|")) return [];
    if (index === 1 && isMarkdownSeparator(line)) continue;
    const stripped = line.replace(/^\|/, "").replace(/\|$/, "");
    rows.push(stripped.split("|").map((cell) => cell.trim()));
  }
  return rows;
}

function parseCsvRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += char;
      }
      continue;
    }
    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function countUnquotedDelimiter(line: string, delimiter: string): number {
  let count = 0;
  let inQuotes = false;
  let atFieldStart = true;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (inQuotes) {
      if (char === '"') {
        if (line[index + 1] === '"') {
          index += 1;
        } else {
          inQuotes = false;
        }
      }
      continue;
    }

    if (char === '"' && atFieldStart) {
      inQuotes = true;
      atFieldStart = false;
    } else if (char === delimiter) {
      count += 1;
      atFieldStart = true;
    } else if (char === "," || char === "\t") {
      atFieldStart = true;
    } else if (char !== " ") {
      atFieldStart = false;
    }
  }

  return count;
}

function isConsistentCounts(counts: readonly number[]): boolean {
  const nonZero = counts.filter((n) => n > 0);
  if (nonZero.length === 0) return false;
  const first = nonZero[0]!;
  return nonZero.every((n) => n === first);
}

function detectDelimiter(lines: readonly string[]): "\t" | "," | undefined {
  const tabCounts = lines.map((line) => countUnquotedDelimiter(line, "\t"));
  const commaCounts = lines.map((line) => countUnquotedDelimiter(line, ","));
  const tabLines = tabCounts.filter((n) => n > 0).length;
  const commaLines = commaCounts.filter((n) => n > 0).length;

  if (tabLines === 0 && commaLines === 0) return undefined;
  if (tabLines > 0 && commaLines === 0) return "\t";
  if (commaLines > 0 && tabLines === 0) return ",";

  if (tabLines !== commaLines) {
    return tabLines > commaLines ? "\t" : ",";
  }

  const tabsConsistent = isConsistentCounts(tabCounts);
  const commasConsistent = isConsistentCounts(commaCounts);
  if (tabsConsistent !== commasConsistent) {
    return tabsConsistent ? "\t" : ",";
  }

  return "\t";
}

export function parseDelimitedTable(raw: string): string[][] {
  const lines = raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  let rows: string[][];
  if (lines.length >= 2 && lines[0]!.includes("|") && isMarkdownSeparator(lines[1]!)) {
    rows = parseMarkdownTable(lines);
  } else {
    const delimiter = detectDelimiter(lines);
    if (delimiter === "\t") {
      rows = lines.map((line) => line.split("\t").map((cell) => cell.trim()));
    } else if (delimiter === ",") {
      rows = lines.map(parseCsvRow);
    } else {
      return [];
    }
  }

  const maxCols = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (maxCols < 2 && rows.length < 2) return [];
  if (maxCols === 0) return [];

  return rows.map((row) =>
    row.length === maxCols
      ? row
      : [...row, ...Array<string>(maxCols - row.length).fill("")],
  );
}

function escapePlainSegment(segment: string): string {
  return segment
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([&%$#_{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

export function escapeLatexTableCell(cell: string): string {
  const parts: string[] = [];
  const mathPattern = /(?<!\\)\$(?:\\.|[^$])+\$/g;
  let cursor = 0;
  for (let match = mathPattern.exec(cell); match; match = mathPattern.exec(cell)) {
    if (match.index > cursor) {
      parts.push(escapePlainSegment(cell.slice(cursor, match.index)));
    }
    parts.push(match[0]);
    cursor = match.index + match[0].length;
  }
  if (cursor < cell.length) {
    parts.push(escapePlainSegment(cell.slice(cursor)));
  }
  return parts.join("");
}

const NUMERIC_CELL = /^[+-]?\d[\d,.]*(?:%|\s*±\s*[\d,.]+)?$/;

export function inferColumnAlignment(rows: readonly (readonly string[])[]): string {
  if (rows.length === 0) return "";
  const cols = rows[0]!.length;
  const body = rows.length > 1 ? rows.slice(1) : rows;
  const aligns: string[] = [];
  for (let col = 0; col < cols; col += 1) {
    const nonEmpty = body.map((row) => (row[col] ?? "").trim()).filter(Boolean);
    const allNumeric = nonEmpty.length > 0 && nonEmpty.every((cell) => NUMERIC_CELL.test(cell));
    aligns.push(allNumeric ? "r" : "l");
  }
  return aligns.join("");
}

export function tableToBooktabsLatex(
  rows: readonly (readonly string[])[],
  options: { caption?: string; label?: string; asSnippet?: boolean } = {},
): string {
  if (rows.length === 0) return "";
  const align = inferColumnAlignment(rows);
  const asSnippet = Boolean(options.asSnippet);
  const lit = (text: string) => (asSnippet ? escapeSnippetText(text) : text);

  const formatRow = (row: readonly string[]) =>
    lit(`    ${row.map(escapeLatexTableCell).join(" & ")} \\\\`);
  const caption = options.caption !== undefined
    ? lit(options.caption)
    : asSnippet
      ? "${1:Table caption}"
      : "Table caption";
  const labelSlug = options.label !== undefined
    ? lit(options.label)
    : asSnippet
      ? "${2:results}"
      : "results";

  const lines = [
    lit("\\begin{table}[htbp]"),
    lit("  \\centering"),
    `${lit("  \\caption{")}${caption}}`,
    `${lit("  \\label{tab:")}${labelSlug}}`,
    lit(`  \\begin{tabular}{${align}}`),
    lit("    \\toprule"),
    formatRow(rows[0]!),
  ];
  if (rows.length > 1) {
    lines.push(lit("    \\midrule"));
    for (const row of rows.slice(1)) {
      lines.push(formatRow(row));
    }
  }
  lines.push(lit("    \\bottomrule"), lit("  \\end{tabular}"), lit("\\end{table}"));
  return lines.join("\n");
}
