import type { DuplicateMatchReason, PaperRecord } from "./model";
import type { ReferenceInputKind, TitleCandidate } from "./resolver";

export type PaperFilter = "all" | "cited" | "uncited";
export type PaperSort = "author" | "year" | "cited" | "bib";

export type PapersWebviewState = {
  status: "no-workspace" | "no-bibliography" | "loading" | "ready" | "error";
  bibliographyLabel: string;
  folderLabel?: string;
  discoveredCount: number;
  papers: PaperRecord[];
  errors: Array<{ line: number; reason: string; key?: string }>;
  message?: string;
  filter: PaperFilter;
  sort: PaperSort;
  defaultCiteCommand: string;
};

export type PapersAddPreview = {
  kind: ReferenceInputKind;
  key: string;
  title: string;
  authors: string;
  year: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  bibtex: string;
};

export type PapersAddLookupResult =
  | { kind: "candidates"; candidates: TitleCandidate[] }
  | { kind: "preview"; preview: PapersAddPreview }
  | { kind: "duplicate"; paper: PaperRecord; reason: DuplicateMatchReason }
  | { kind: "error"; message: string }
  | { kind: "added"; key: string; title: string };

export type PapersHostMessage =
  | { type: "state"; state: PapersWebviewState }
  | { type: "openAddDrawer" }
  | { type: "addLookupResult"; result: PapersAddLookupResult };

export type PapersWebviewMessage =
  | { type: "ready" }
  | { type: "insertCitation"; key: string }
  | { type: "openEntry"; key?: string; line?: number }
  | { type: "openLocation"; file: string; line: number }
  | { type: "copyKey"; key: string }
  | { type: "renameKey"; key: string }
  | { type: "openLink"; key: string }
  | { type: "refresh" }
  | { type: "selectBibliography" }
  | { type: "setFilter"; filter: PaperFilter }
  | { type: "setSort"; sort: PaperSort }
  | { type: "lookupAdd"; input: string }
  | { type: "selectTitleCandidate"; doi: string }
  | { type: "confirmAdd"; bibtex: string; key: string; insertAfter: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFilter(value: unknown): value is PaperFilter {
  return value === "all" || value === "cited" || value === "uncited";
}

function isSort(value: unknown): value is PaperSort {
  return value === "author" || value === "year" || value === "cited" || value === "bib";
}

export function parsePapersWebviewMessage(value: unknown): PapersWebviewMessage | null {
  if (!isRecord(value)) return null;

  switch (value.type) {
    case "ready":
      return { type: "ready" };
    case "insertCitation":
      return nonEmpty(value.key) ? { type: "insertCitation", key: value.key.trim() } : null;
    case "openEntry": {
      const hasKey = nonEmpty(value.key);
      const hasLine = typeof value.line === "number" && Number.isInteger(value.line) && value.line > 0;
      if (!hasKey && !hasLine) return null;
      return {
        type: "openEntry",
        ...(hasKey ? { key: (value.key as string).trim() } : {}),
        ...(hasLine ? { line: value.line as number } : {}),
      };
    }
    case "openLocation":
      return nonEmpty(value.file) &&
        typeof value.line === "number" &&
        Number.isInteger(value.line) &&
        value.line > 0
        ? { type: "openLocation", file: value.file, line: value.line }
        : null;
    case "copyKey":
      return nonEmpty(value.key) ? { type: "copyKey", key: value.key.trim() } : null;
    case "renameKey":
      return nonEmpty(value.key) ? { type: "renameKey", key: value.key.trim() } : null;
    case "openLink":
      return nonEmpty(value.key) ? { type: "openLink", key: value.key.trim() } : null;
    case "refresh":
      return { type: "refresh" };
    case "selectBibliography":
      return { type: "selectBibliography" };
    case "setFilter":
      return isFilter(value.filter) ? { type: "setFilter", filter: value.filter } : null;
    case "setSort":
      return isSort(value.sort) ? { type: "setSort", sort: value.sort } : null;
    case "lookupAdd":
      return nonEmpty(value.input) && value.input.length <= 50_000
        ? { type: "lookupAdd", input: value.input.trim() }
        : null;
    case "selectTitleCandidate":
      return nonEmpty(value.doi) ? { type: "selectTitleCandidate", doi: value.doi.trim() } : null;
    case "confirmAdd":
      return nonEmpty(value.bibtex) &&
        value.bibtex.length <= 50_000 &&
        nonEmpty(value.key) &&
        typeof value.insertAfter === "boolean"
        ? {
            type: "confirmAdd",
            bibtex: value.bibtex,
            key: value.key.trim(),
            insertAfter: value.insertAfter,
          }
        : null;
    default:
      return null;
  }
}
