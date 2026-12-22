import { describe, expect, it } from "vitest";
import {
  buildCitationLocationItems,
  buildLauncherTitleButtons,
  buildPaperItemButtons,
  buildPaperQuickPickMetadata,
  buildQuickAddMetadata,
  countLauncherPapers,
  filterAndSortLauncherPapers,
  formatCitationLocationsTitle,
  formatLauncherTitle,
  launcherSortToPaperSort,
  looksLikeDirectPaperInput,
  nextLauncherFilter,
  nextLauncherSort,
  normalizeQuickAddInput,
  paperSortToLauncherSort,
  shouldShowQuickAdd,
} from "./launcher";
import type { PaperRecord } from "./model";

const vaswani: PaperRecord = {
  key: "vaswani2017attention",
  entryType: "inproceedings",
  title: "Attention Is All You Need",
  authors: "Ashish Vaswani and Noam Shazeer",
  firstAuthor: "Vaswani",
  year: "2017",
  venue: "NeurIPS",
  arxivId: "1706.03762",
  path: "references.bib",
  line: 12,
  bibOrder: 1,
  haystack: "vaswani2017attention\nattention is all you need\nashish vaswani and noam shazeer\nneurips\n2017\n1706.03762",
  uses: 4,
  occurrences: [
    { file: "main.tex", line: 10, snippet: "Transformers \\cite{vaswani2017attention} changed NLP." },
    { file: "sections/method.tex", line: 42, snippet: "Following \\citet{vaswani2017attention}, we scale dot products." },
  ],
};

const lecun: PaperRecord = {
  key: "lecun2015deep",
  entryType: "article",
  title: "Deep learning",
  authors: "Yann LeCun and Yoshua Bengio and Geoffrey Hinton",
  firstAuthor: "LeCun",
  year: "2015",
  venue: "Nature",
  doi: "10.1038/nature14539",
  path: "references.bib",
  line: 1,
  bibOrder: 0,
  haystack: "lecun2015deep\ndeep learning\nyann lecun and yoshua bengio and geoffrey hinton\nnature\n2015\n10.1038/nature14539",
  uses: 0,
};

const devlin: PaperRecord = {
  key: "devlin2019bert",
  entryType: "inproceedings",
  title: "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
  authors: "Jacob Devlin and Ming-Wei Chang",
  firstAuthor: "Devlin",
  year: "2019",
  venue: "NAACL",
  url: "https://aclanthology.org/N19-1423/",
  path: "references.bib",
  line: 25,
  bibOrder: 2,
  haystack: "devlin2019bert\nbert: pre-training of deep bidirectional transformers for language understanding\njacob devlin and ming-wei chang\nnaacl\n2019\nhttps://aclanthology.org/n19-1423/",
  uses: 1,
  occurrences: [
    { file: "main.tex", line: 18, snippet: "Pretrained encoders \\cite{devlin2019bert}." },
  ],
};

const undated: PaperRecord = {
  key: "knuth_notes",
  entryType: "misc",
  title: "Unpublished Typography Notes",
  authors: "Donald Knuth",
  firstAuthor: "Knuth",
  year: "",
  venue: "",
  path: "references.bib",
  line: 40,
  bibOrder: 3,
  haystack: "knuth_notes\nunpublished typography notes\ndonald knuth",
};

const library = [vaswani, lecun, devlin, undated];

describe("launcher filter and sort cycling", () => {
  it("cycles filters all -> cited -> uncited -> all", () => {
    expect(nextLauncherFilter("all")).toBe("cited");
    expect(nextLauncherFilter("cited")).toBe("uncited");
    expect(nextLauncherFilter("uncited")).toBe("all");
  });

  it("cycles sorts author -> year -> uses -> bib -> author", () => {
    expect(nextLauncherSort("author")).toBe("year");
    expect(nextLauncherSort("year")).toBe("uses");
    expect(nextLauncherSort("uses")).toBe("bib");
    expect(nextLauncherSort("bib")).toBe("author");
  });

  it("maps between webview PaperSort and LauncherSort", () => {
    expect(paperSortToLauncherSort("cited")).toBe("uses");
    expect(paperSortToLauncherSort("year")).toBe("year");
    expect(launcherSortToPaperSort("uses")).toBe("cited");
    expect(launcherSortToPaperSort("bib")).toBe("bib");
  });
});

describe("countLauncherPapers", () => {
  it("counts all, cited, and uncited papers accurately", () => {
    expect(countLauncherPapers(library)).toEqual({ all: 4, cited: 2, uncited: 2 });
    expect(countLauncherPapers([])).toEqual({ all: 0, cited: 0, uncited: 0 });
  });
});

describe("filterAndSortLauncherPapers", () => {
  it("supports case-insensitive multi-token search across author, year, title, venue, and key", () => {
    expect(filterAndSortLauncherPapers(library, "vaswani 2017", "all", "author").map((p) => p.key))
      .toEqual(["vaswani2017attention"]);
    expect(filterAndSortLauncherPapers(library, "NEURIPS attention", "all", "author").map((p) => p.key))
      .toEqual(["vaswani2017attention"]);
    expect(filterAndSortLauncherPapers(library, "deep 2019", "all", "author").map((p) => p.key))
      .toEqual(["devlin2019bert"]);
    expect(filterAndSortLauncherPapers(library, "vaswani 2024", "all", "author"))
      .toEqual([]);
  });

  it("matches existing papers when pasting prefixed or versioned DOI and arXiv queries", () => {
    expect(filterAndSortLauncherPapers(library, "https://doi.org/10.1038/nature14539", "all", "author").map((p) => p.key))
      .toEqual(["lecun2015deep"]);
    expect(filterAndSortLauncherPapers(library, "doi.org/10.1038/nature14539", "all", "author").map((p) => p.key))
      .toEqual(["lecun2015deep"]);
    expect(filterAndSortLauncherPapers(library, "https://arxiv.org/abs/1706.03762v7", "all", "author").map((p) => p.key))
      .toEqual(["vaswani2017attention"]);
    expect(filterAndSortLauncherPapers(library, "arXiv:1706.03762", "all", "author").map((p) => p.key))
      .toEqual(["vaswani2017attention"]);
  });

  it("filters by cited and uncited states", () => {
    expect(filterAndSortLauncherPapers(library, "", "cited", "author").map((p) => p.key))
      .toEqual(["devlin2019bert", "vaswani2017attention"]);
    expect(filterAndSortLauncherPapers(library, "", "uncited", "author").map((p) => p.key))
      .toEqual(["knuth_notes", "lecun2015deep"]);
  });

  it("sorts cleanly by author, year descending, uses descending, and bib order without mutating input", () => {
    const before = library.map((p) => p.key);

    expect(filterAndSortLauncherPapers(library, "", "all", "author").map((p) => p.key))
      .toEqual(["devlin2019bert", "knuth_notes", "lecun2015deep", "vaswani2017attention"]);
    expect(filterAndSortLauncherPapers(library, "", "all", "year").map((p) => p.key))
      .toEqual(["devlin2019bert", "vaswani2017attention", "lecun2015deep", "knuth_notes"]);
    expect(filterAndSortLauncherPapers(library, "", "all", "uses").map((p) => p.key))
      .toEqual(["vaswani2017attention", "devlin2019bert", "knuth_notes", "lecun2015deep"]);
    expect(filterAndSortLauncherPapers(library, "", "all", "bib").map((p) => p.key))
      .toEqual(["lecun2015deep", "vaswani2017attention", "devlin2019bert", "knuth_notes"]);

    expect(library.map((p) => p.key)).toEqual(before);
  });

  it("falls back to line number when bibOrder is omitted", () => {
    const withoutOrder = [
      { ...vaswani, bibOrder: undefined, line: 30 },
      { ...lecun, bibOrder: undefined, line: 5 },
    ];
    expect(filterAndSortLauncherPapers(withoutOrder, "", "all", "bib").map((p) => p.key))
      .toEqual(["lecun2015deep", "vaswani2017attention"]);
  });
});

describe("direct paper input detection and quick add visibility", () => {
  it("detects DOIs, arXiv IDs/URLs, BibTeX snippets, and URLs", () => {
    expect(looksLikeDirectPaperInput("10.1038/nature14539")).toBe(true);
    expect(looksLikeDirectPaperInput("doi:10.1038/nature14539")).toBe(true);
    expect(looksLikeDirectPaperInput("https://doi.org/10.1038/nature14539")).toBe(true);
    expect(looksLikeDirectPaperInput("http://dx.doi.org/10.1038/nature14539")).toBe(true);
    expect(looksLikeDirectPaperInput("doi.org/10.1038/nature14539")).toBe(true);

    expect(looksLikeDirectPaperInput("1706.03762")).toBe(true);
    expect(looksLikeDirectPaperInput("1706.03762v7")).toBe(true);
    expect(looksLikeDirectPaperInput("arXiv:1706.03762")).toBe(true);
    expect(looksLikeDirectPaperInput("hep-th/9901001")).toBe(true);
    expect(looksLikeDirectPaperInput("https://arxiv.org/abs/1706.03762")).toBe(true);
    expect(looksLikeDirectPaperInput("https://arxiv.org/pdf/1706.03762.pdf")).toBe(true);
    expect(looksLikeDirectPaperInput("arxiv.org/abs/1706.03762")).toBe(true);

    expect(looksLikeDirectPaperInput("@article{vaswani2017, title={Attention}}")).toBe(true);
    expect(looksLikeDirectPaperInput("% comment\n@inproceedings{k, title={T}}")).toBe(true);

    expect(looksLikeDirectPaperInput("https://openreview.net/forum?id=abc123")).toBe(true);
    expect(looksLikeDirectPaperInput("http://example.com/paper.pdf")).toBe(true);
  });

  it("does not misclassify plain search queries or empty input as direct paper input", () => {
    expect(looksLikeDirectPaperInput("")).toBe(false);
    expect(looksLikeDirectPaperInput("   ")).toBe(false);
    expect(looksLikeDirectPaperInput("vaswani 2017")).toBe(false);
    expect(looksLikeDirectPaperInput("Attention Is All You Need")).toBe(false);
    expect(looksLikeDirectPaperInput("2017")).toBe(false);
    expect(looksLikeDirectPaperInput("10.5")).toBe(false);
    expect(looksLikeDirectPaperInput("https://")).toBe(false);
  });

  it("normalizes schemeless doi.org and arxiv.org URLs for downstream resolution", () => {
    expect(normalizeQuickAddInput("doi.org/10.1038/nature14539"))
      .toBe("https://doi.org/10.1038/nature14539");
    expect(normalizeQuickAddInput("arxiv.org/abs/1706.03762"))
      .toBe("https://arxiv.org/abs/1706.03762");
    expect(normalizeQuickAddInput("  10.1038/nature14539  "))
      .toBe("10.1038/nature14539");
  });

  it("decides when to show Quick Add across empty, matched, unmatched, and direct-input states", () => {
    expect(shouldShowQuickAdd("", 4, 4)).toBe(false);
    expect(shouldShowQuickAdd("   ", 4, 4)).toBe(false);
    expect(shouldShowQuickAdd("vaswani", 1, 4)).toBe(false);
    expect(shouldShowQuickAdd("nonexistent paper", 0, 4)).toBe(true);
    expect(shouldShowQuickAdd("10.1038/nature14539", 1, 4)).toBe(true);
    expect(shouldShowQuickAdd("arXiv:1706.03762", 1, 4)).toBe(true);
    expect(shouldShowQuickAdd("@article{a, title={B}}", 1, 4)).toBe(true);
    expect(shouldShowQuickAdd("", 0, 0)).toBe(true);
  });
});

describe("title and QuickPick item formatting", () => {
  it("formats concise launcher titles with bibliography, active filter count, and sort", () => {
    const counts = { all: 42, cited: 15, uncited: 27 };
    expect(formatLauncherTitle("references.bib", "all", "year", counts))
      .toBe("Papers · references.bib · All (42) · Year ↓");
    expect(formatLauncherTitle("refs/main.bib", "cited", "uses", counts))
      .toBe("Papers · refs/main.bib · Cited (15) · Most cited");
    expect(formatLauncherTitle("references.bib", "uncited", "author", counts))
      .toBe("Papers · references.bib · Uncited (27) · Author");
    expect(formatLauncherTitle("references.bib", "all", "bib", counts))
      .toBe("Papers · references.bib · All (42) · Bib order");
    expect(formatLauncherTitle(undefined, "all", "author", { all: 0, cited: 0, uncited: 0 }))
      .toBe("Papers · All (0) · Author");
  });

  it("builds paper QuickPick metadata without duplicating citation counts", () => {
    expect(buildPaperQuickPickMetadata(vaswani)).toEqual({
      label: "Attention Is All You Need",
      description: "Vaswani · 2017 · 4×",
      detail: "vaswani2017attention · NeurIPS · references.bib:12",
    });

    expect(buildPaperQuickPickMetadata(undated)).toEqual({
      label: "Unpublished Typography Notes",
      description: "Knuth",
      detail: "knuth_notes · references.bib:40",
    });
  });

  it("builds all five launcher title-bar buttons with next-state tooltips", () => {
    const buttons = buildLauncherTitleButtons("all", "author");
    expect(buttons.map((b) => b.action)).toEqual([
      "cycleFilter",
      "cycleSort",
      "addPaper",
      "selectBib",
      "refresh",
    ]);
    expect(buttons[0]!.tooltip).toContain("All");
    expect(buttons[0]!.tooltip).toContain("Cited");
    expect(buttons[1]!.tooltip).toContain("Author");
    expect(buttons[1]!.tooltip).toContain("Year ↓");
  });

  it("includes per-item buttons conditionally based on citation uses and external links", () => {
    const vaswaniButtons = buildPaperItemButtons(vaswani);
    expect(vaswaniButtons.map((b) => b.action)).toEqual([
      "copyKey",
      "openEntry",
      "jumpCitations",
      "openLink",
    ]);
    expect(vaswaniButtons[2]!.tooltip).toBe("Jump to citations (4 locations)");

    const devlinButtons = buildPaperItemButtons(devlin);
    expect(devlinButtons[2]!.tooltip).toBe("Jump to citation (1 location)");

    expect(buildPaperItemButtons(lecun).map((b) => b.action)).toEqual([
      "copyKey",
      "openEntry",
      "openLink",
    ]);

    expect(buildPaperItemButtons(undated).map((b) => b.action)).toEqual([
      "copyKey",
      "openEntry",
    ]);
  });

  it("builds tailored Quick Add rows for empty, DOI, arXiv, BibTeX, URL, and title inputs", () => {
    expect(buildQuickAddMetadata("")).toEqual({
      label: "$(add) Add paper…",
      description: "DOI, arXiv ID, title, URL, or BibTeX",
    });

    expect(buildQuickAddMetadata("doi.org/10.1038/nature14539")).toMatchObject({
      label: "$(add) Add paper by DOI: doi.org/10.1038/nature14539",
      description: "Look up via Crossref",
      initialInput: "https://doi.org/10.1038/nature14539",
    });

    expect(buildQuickAddMetadata("1706.03762")).toMatchObject({
      label: "$(add) Add paper by arXiv: 1706.03762",
      description: "Look up via arXiv",
      initialInput: "1706.03762",
    });

    expect(buildQuickAddMetadata("@article{k, title={Hello}}")).toMatchObject({
      label: "$(add) Add BibTeX entry",
      description: "Import pasted BibTeX",
      detail: "@article{k, title={Hello}}",
      initialInput: "@article{k, title={Hello}}",
    });

    expect(buildQuickAddMetadata("https://openreview.net/forum?id=abc")).toMatchObject({
      label: "$(add) Add paper from URL: https://openreview.net/forum?id=abc",
      description: "Look up reference",
      initialInput: "https://openreview.net/forum?id=abc",
    });

    expect(buildQuickAddMetadata("Neural Scaling Laws")).toMatchObject({
      label: "$(add) Search Crossref & add \"Neural Scaling Laws\"",
      description: "Look up paper by title",
      initialInput: "Neural Scaling Laws",
    });
  });

  it("formats citation location rows and nested picker titles", () => {
    const rows = buildCitationLocationItems(vaswani.occurrences ?? []);
    expect(rows).toEqual([
      {
        label: "main.tex:10",
        detail: "Transformers \\cite{vaswani2017attention} changed NLP.",
        occurrence: vaswani.occurrences![0],
      },
      {
        label: "sections/method.tex:42",
        detail: "Following \\citet{vaswani2017attention}, we scale dot products.",
        occurrence: vaswani.occurrences![1],
      },
    ]);

    expect(formatCitationLocationsTitle({ key: "vaswani2017attention", uses: 4 }, 4))
      .toBe("Citations · vaswani2017attention (4)");
    expect(formatCitationLocationsTitle({ key: "vaswani2017attention", uses: 65 }, 50))
      .toBe("Citations · vaswani2017attention (50 of 65)");
  });
});
