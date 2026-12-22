import type { CitationOccurrence } from "./citations";
import { normalizeArxivId, normalizeDoi, type PaperRecord } from "./model";
import { detectReferenceInput } from "./resolver";
import { paperLinkTarget } from "./tree";
import type { PaperSort } from "./webview-protocol";

export type LauncherFilter = "all" | "cited" | "uncited";
export type LauncherSort = "author" | "year" | "uses" | "bib";

export type LauncherCounts = {
  all: number;
  cited: number;
  uncited: number;
};

export type LauncherTitleAction =
  | "cycleFilter"
  | "cycleSort"
  | "addPaper"
  | "selectBib"
  | "refresh";

export type LauncherItemAction =
  | "copyKey"
  | "openEntry"
  | "jumpCitations"
  | "openLink";

export type LauncherButtonDescriptor<TAction extends string> = {
  action: TAction;
  icon: string;
  tooltip: string;
};

export type PaperQuickPickMetadata = {
  label: string;
  description: string;
  detail: string;
};

export type QuickAddMetadata = {
  label: string;
  description: string;
  detail?: string;
  initialInput?: string;
};

export type CitationLocationRow = {
  label: string;
  detail: string;
  occurrence: CitationOccurrence;
};

const FILTER_ORDER: readonly LauncherFilter[] = ["all", "cited", "uncited"];
const SORT_ORDER: readonly LauncherSort[] = ["author", "year", "uses", "bib"];

const SCHEMELESS_DOI_URL = /^(?:dx\.)?doi\.org\/10\.\d{4,9}\/\S+$/i;
const SCHEMELESS_ARXIV_URL = /^(?:www\.)?arxiv\.org\/(?:abs|pdf|html)\/(?:[a-z-]+(?:\.[a-z]{2})?\/\d{7}|\d{4}\.\d{4,5})(?:v\d+)?(?:\.pdf)?\/?$/i;
const HTTP_URL = /^https?:\/\/[^\s/$.?#]\S*$/i;

export function nextLauncherFilter(filter: LauncherFilter): LauncherFilter {
  const index = FILTER_ORDER.indexOf(filter);
  return FILTER_ORDER[(index + 1) % FILTER_ORDER.length]!;
}

export function nextLauncherSort(sort: LauncherSort): LauncherSort {
  const index = SORT_ORDER.indexOf(sort);
  return SORT_ORDER[(index + 1) % SORT_ORDER.length]!;
}

export function paperSortToLauncherSort(sort: PaperSort): LauncherSort {
  return sort === "cited" ? "uses" : sort;
}

export function launcherSortToPaperSort(sort: LauncherSort): PaperSort {
  return sort === "uses" ? "cited" : sort;
}

export function launcherFilterLabel(filter: LauncherFilter): string {
  switch (filter) {
    case "all":
      return "All";
    case "cited":
      return "Cited";
    case "uncited":
      return "Uncited";
  }
}

export function launcherSortLabel(sort: LauncherSort): string {
  switch (sort) {
    case "author":
      return "Author";
    case "year":
      return "Year ↓";
    case "uses":
      return "Most cited";
    case "bib":
      return "Bib order";
  }
}

export function countLauncherPapers(papers: readonly PaperRecord[]): LauncherCounts {
  let cited = 0;
  for (const paper of papers) {
    if ((paper.uses ?? 0) > 0) cited += 1;
  }
  return {
    all: papers.length,
    cited,
    uncited: papers.length - cited,
  };
}

export function normalizeQuickAddInput(query: string): string {
  const trimmed = query.trim();
  if (SCHEMELESS_DOI_URL.test(trimmed) || SCHEMELESS_ARXIV_URL.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function tokenMatchesHaystack(haystack: string, token: string): boolean {
  if (haystack.includes(token)) return true;

  const normalized = normalizeQuickAddInput(token);
  if (/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/i.test(normalized)) {
    const doi = normalizeDoi(normalized);
    if (doi && haystack.includes(doi)) return true;
  }

  const arxiv = normalizeArxivId(normalized);
  if (arxiv && haystack.includes(arxiv)) return true;

  return false;
}

export function filterAndSortLauncherPapers(
  papers: readonly PaperRecord[],
  query: string,
  filter: LauncherFilter,
  sort: LauncherSort,
): PaperRecord[] {
  let list = papers.filter((paper) => {
    const uses = paper.uses ?? 0;
    if (filter === "cited") return uses > 0;
    if (filter === "uncited") return uses === 0;
    return true;
  });

  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length > 0) {
    list = list.filter((paper) => {
      const haystack = paper.haystack.toLowerCase();
      return tokens.every((token) => tokenMatchesHaystack(haystack, token));
    });
  }

  const sorted = [...list];
  switch (sort) {
    case "year":
      return sorted.sort((left, right) =>
        right.year.localeCompare(left.year, undefined, { numeric: true })
        || left.firstAuthor.localeCompare(right.firstAuthor)
        || left.title.localeCompare(right.title)
        || left.key.localeCompare(right.key));
    case "uses":
      return sorted.sort((left, right) =>
        (right.uses ?? 0) - (left.uses ?? 0)
        || left.firstAuthor.localeCompare(right.firstAuthor)
        || left.title.localeCompare(right.title)
        || left.key.localeCompare(right.key));
    case "bib":
      return sorted.sort((left, right) =>
        (left.bibOrder ?? left.line) - (right.bibOrder ?? right.line)
        || left.key.localeCompare(right.key));
    case "author":
      return sorted.sort((left, right) =>
        left.firstAuthor.localeCompare(right.firstAuthor)
        || left.year.localeCompare(right.year, undefined, { numeric: true })
        || left.title.localeCompare(right.title)
        || left.key.localeCompare(right.key));
  }
}

export function looksLikeDirectPaperInput(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  const normalized = normalizeQuickAddInput(trimmed);
  if (detectReferenceInput(normalized) !== "title") return true;
  return HTTP_URL.test(normalized);
}

export function shouldShowQuickAdd(
  query: string,
  matchedCount: number,
  totalPapers?: number,
): boolean {
  if (totalPapers === 0) return true;
  const trimmed = query.trim();
  if (!trimmed) return false;
  return looksLikeDirectPaperInput(trimmed) || matchedCount === 0;
}

export function formatLauncherTitle(
  bibName: string | undefined,
  filter: LauncherFilter,
  sort: LauncherSort,
  counts: LauncherCounts,
): string {
  const activeCount = filter === "cited"
    ? counts.cited
    : filter === "uncited"
      ? counts.uncited
      : counts.all;

  return [
    "Papers",
    bibName?.trim(),
    `${launcherFilterLabel(filter)} (${activeCount})`,
    launcherSortLabel(sort),
  ]
    .filter(Boolean)
    .join(" · ");
}

export function buildPaperQuickPickMetadata(paper: PaperRecord): PaperQuickPickMetadata {
  return {
    label: paper.title,
    description: [
      paper.firstAuthor,
      paper.year,
      paper.uses === undefined ? "" : `${paper.uses}×`,
    ]
      .filter(Boolean)
      .join(" · "),
    detail: [paper.key, paper.venue, `${paper.path}:${paper.line}`]
      .filter(Boolean)
      .join(" · "),
  };
}

export function buildLauncherTitleButtons(
  filter: LauncherFilter,
  sort: LauncherSort,
): LauncherButtonDescriptor<LauncherTitleAction>[] {
  return [
    {
      action: "cycleFilter",
      icon: "filter",
      tooltip: `Filter: ${launcherFilterLabel(filter)} (click for ${launcherFilterLabel(nextLauncherFilter(filter))})`,
    },
    {
      action: "cycleSort",
      icon: "arrow-swap",
      tooltip: `Sort: ${launcherSortLabel(sort)} (click for ${launcherSortLabel(nextLauncherSort(sort))})`,
    },
    {
      action: "addPaper",
      icon: "add",
      tooltip: "Add paper by DOI, arXiv, title, or BibTeX",
    },
    {
      action: "selectBib",
      icon: "book",
      tooltip: "Select project bibliography",
    },
    {
      action: "refresh",
      icon: "refresh",
      tooltip: "Refresh bibliography and citation counts",
    },
  ];
}

export function buildPaperItemButtons(
  paper: PaperRecord,
): LauncherButtonDescriptor<LauncherItemAction>[] {
  const buttons: LauncherButtonDescriptor<LauncherItemAction>[] = [
    {
      action: "copyKey",
      icon: "copy",
      tooltip: `Copy citation key (${paper.key})`,
    },
    {
      action: "openEntry",
      icon: "go-to-file",
      tooltip: `Open .bib entry (${paper.path}:${paper.line})`,
    },
  ];

  const uses = paper.uses ?? 0;
  if (uses > 0) {
    buttons.push({
      action: "jumpCitations",
      icon: "references",
      tooltip: `Jump to ${uses === 1 ? "citation (1 location)" : `citations (${uses} locations)`}`,
    });
  }

  const link = paperLinkTarget(paper);
  if (link) {
    buttons.push({
      action: "openLink",
      icon: "link-external",
      tooltip: `Open paper link (${link})`,
    });
  }

  return buttons;
}

function truncateText(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}…` : value;
}

export function buildQuickAddMetadata(query: string): QuickAddMetadata {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      label: "$(add) Add paper…",
      description: "DOI, arXiv ID, title, URL, or BibTeX",
    };
  }

  const normalized = normalizeQuickAddInput(trimmed);
  const kind = detectReferenceInput(normalized);

  if (kind === "bibtex") {
    const previewLine = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith("%")) ?? trimmed;
    return {
      label: "$(add) Add BibTeX entry",
      description: "Import pasted BibTeX",
      detail: truncateText(previewLine, 90),
      initialInput: normalized,
    };
  }

  if (kind === "doi") {
    return {
      label: `$(add) Add paper by DOI: ${truncateText(trimmed, 72)}`,
      description: "Look up via Crossref",
      initialInput: normalized,
    };
  }

  if (kind === "arxiv") {
    return {
      label: `$(add) Add paper by arXiv: ${truncateText(trimmed, 72)}`,
      description: "Look up via arXiv",
      initialInput: normalized,
    };
  }

  if (HTTP_URL.test(normalized)) {
    return {
      label: `$(add) Add paper from URL: ${truncateText(trimmed, 72)}`,
      description: "Look up reference",
      initialInput: normalized,
    };
  }

  return {
    label: `$(add) Search Crossref & add "${truncateText(trimmed, 64)}"`,
    description: "Look up paper by title",
    initialInput: normalized,
  };
}

export function buildCitationLocationItems(
  occurrences: readonly CitationOccurrence[],
): CitationLocationRow[] {
  return occurrences.map((occurrence) => ({
    label: `${occurrence.file}:${occurrence.line}`,
    detail: occurrence.snippet,
    occurrence,
  }));
}

export function formatCitationLocationsTitle(
  paper: Pick<PaperRecord, "key" | "uses">,
  displayedCount: number,
): string {
  const total = paper.uses ?? displayedCount;
  const countLabel = total > displayedCount
    ? `${displayedCount} of ${total}`
    : `${total}`;
  return `Citations · ${paper.key} (${countLabel})`;
}
