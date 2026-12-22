import { describe, expect, it } from "vitest";
import { paperLinkTarget, searchPaperItem } from "./tree";
import type { PaperRecord } from "./model";

const paper: PaperRecord = {
  key: "vaswani2017attention",
  entryType: "inproceedings",
  title: "Attention Is All You Need",
  authors: "Ashish Vaswani and Noam Shazeer",
  firstAuthor: "Vaswani",
  year: "2017",
  venue: "NeurIPS",
  doi: "10.1/x",
  arxivId: "1706.03762",
  path: "references.bib",
  line: 3,
  haystack: "vaswani2017attention attention is all you need ashish vaswani 2017 neurips",
  uses: 4,
};

describe("paper command rows", () => {
  it("builds searchable Quick Pick rows without duplicating citation counts", () => {
    const item = searchPaperItem(paper);

    expect(item).toMatchObject({
      label: "Attention Is All You Need",
      description: "Vaswani · 2017 · 4×",
      detail: "vaswani2017attention · NeurIPS · references.bib:3",
      paper,
    });
  });

  it("chooses DOI before arXiv and URL as the external link", () => {
    expect(paperLinkTarget(paper)).toBe("https://doi.org/10.1/x");
    expect(paperLinkTarget({ ...paper, doi: undefined })).toBe("https://arxiv.org/abs/1706.03762");
    expect(paperLinkTarget({ ...paper, doi: undefined, arxivId: undefined })).toBeUndefined();
    expect(paperLinkTarget({ ...paper, doi: undefined, arxivId: undefined, url: "https://example.com/paper" })).toBe("https://example.com/paper");
  });
});
