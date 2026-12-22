import type { PaperRecord } from "./model";

export type PaperQuickPickRow = {
  label: string;
  description: string;
  detail: string;
  paper: PaperRecord;
};

export function searchPaperItem(paper: PaperRecord): PaperQuickPickRow {
  return {
    label: paper.title,
    description: [paper.firstAuthor, paper.year, paper.uses === undefined ? "" : `${paper.uses}×`].filter(Boolean).join(" · "),
    detail: [paper.key, paper.venue, `${paper.path}:${paper.line}`].filter(Boolean).join(" · "),
    paper,
  };
}

export function paperLinkTarget(paper: Pick<PaperRecord, "doi" | "arxivId" | "url">): string | undefined {
  if (paper.doi) return `https://doi.org/${paper.doi}`;
  if (paper.arxivId) return `https://arxiv.org/abs/${paper.arxivId}`;
  return paper.url;
}
