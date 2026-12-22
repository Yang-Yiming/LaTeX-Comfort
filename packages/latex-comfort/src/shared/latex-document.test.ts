import { describe, expect, it } from "vitest";
import {
  EXTENDED_TEX_EXTENSIONS,
  isBibDocument,
  isLatexDocument,
  isLatexEditor,
  isLatexPath,
  LATEX_LANGUAGE_IDS,
  LATEX_LANGUAGES,
  LATEX_SELECTOR,
  latexSelectorForScheme,
  TEX_EXTENSIONS,
} from "./latex-document";

describe("latex-document constants and selectors", () => {
  it("exports canonical LaTeX language ids, set, selector, and extensions", () => {
    expect(LATEX_LANGUAGE_IDS).toEqual(["latex", "tex", "latex-expl3"]);
    expect([...LATEX_LANGUAGES]).toEqual(["latex", "tex", "latex-expl3"]);
    expect(LATEX_SELECTOR).toEqual([
      { language: "latex" },
      { language: "tex" },
      { language: "latex-expl3" },
    ]);
    expect(TEX_EXTENSIONS).toEqual([".tex", ".ltx"]);
    expect(EXTENDED_TEX_EXTENSIONS).toEqual([".tex", ".ltx", ".ctx"]);
  });

  it("builds scheme-scoped document selectors with or without a glob pattern", () => {
    expect(latexSelectorForScheme("overleaf-workshop")).toEqual([
      { scheme: "overleaf-workshop", language: "latex" },
      { scheme: "overleaf-workshop", language: "tex" },
      { scheme: "overleaf-workshop", language: "latex-expl3" },
    ]);

    expect(latexSelectorForScheme("overleaf-workshop", "**/*.{tex,ltx,ctx}")).toEqual([
      { scheme: "overleaf-workshop", language: "latex" },
      { scheme: "overleaf-workshop", language: "tex" },
      { scheme: "overleaf-workshop", language: "latex-expl3" },
      { scheme: "overleaf-workshop", pattern: "**/*.{tex,ltx,ctx}" },
    ]);
  });
});

describe("isLatexPath", () => {
  it("matches default .tex and .ltx paths case-insensitively", () => {
    expect(isLatexPath("main.tex")).toBe(true);
    expect(isLatexPath("/workspace/chapters/Intro.TEX")).toBe(true);
    expect(isLatexPath("C:\\papers\\appendix.Ltx")).toBe(true);
    expect(isLatexPath("context.ctx")).toBe(false);
    expect(isLatexPath("refs.bib")).toBe(false);
    expect(isLatexPath("main.tex.bak")).toBe(false);
    expect(isLatexPath("tex")).toBe(false);
    expect(isLatexPath("")).toBe(false);
  });

  it("supports custom extension lists such as EXTENDED_TEX_EXTENSIONS", () => {
    expect(isLatexPath("document.ctx", EXTENDED_TEX_EXTENSIONS)).toBe(true);
    expect(isLatexPath("DOCUMENT.CTX", EXTENDED_TEX_EXTENSIONS)).toBe(true);
    expect(isLatexPath("main.tex", [".TEX"])).toBe(true);
    expect(isLatexPath("main.tex", [])).toBe(false);
  });
});

describe("isLatexDocument and isLatexEditor", () => {
  it("matches documents by languageId even without a .tex filename", () => {
    expect(isLatexDocument({ languageId: "latex", fileName: "Untitled-1" })).toBe(true);
    expect(isLatexDocument({ languageId: "tex", fileName: "" })).toBe(true);
    expect(isLatexDocument({ languageId: "latex-expl3", uri: { path: "/pkg.sty" } })).toBe(true);
  });

  it("prefers uri.path over fileName so virtual workspaces are recognized", () => {
    expect(
      isLatexDocument({
        languageId: "plaintext",
        uri: { path: "/chapters/method.tex" },
        fileName: "",
      }),
    ).toBe(true);

    expect(
      isLatexDocument({
        languageId: "plaintext",
        uri: { path: "/appendix.LTX" },
        fileName: "overleaf-virtual",
      }),
    ).toBe(true);
  });

  it("falls back to fileName when uri or uri.path is absent", () => {
    expect(isLatexDocument({ languageId: "plaintext", fileName: "paper.tex" })).toBe(true);
    expect(
      isLatexDocument({ languageId: "plaintext", uri: { path: "" }, fileName: "draft.ltx" }),
    ).toBe(true);
    expect(isLatexDocument({ languageId: "plaintext", fileName: "notes.md" })).toBe(false);
  });

  it("supports extended extensions and handles undefined editors safely", () => {
    const ctxDoc = { languageId: "plaintext", uri: { path: "/book.ctx" } };
    expect(isLatexDocument(ctxDoc)).toBe(false);
    expect(isLatexDocument(ctxDoc, EXTENDED_TEX_EXTENSIONS)).toBe(true);

    expect(isLatexEditor(undefined)).toBe(false);
    expect(isLatexEditor({ document: { languageId: "latex" } })).toBe(true);
    expect(isLatexEditor({ document: ctxDoc })).toBe(false);
    expect(isLatexEditor({ document: ctxDoc, extra: 1 }, EXTENDED_TEX_EXTENSIONS)).toBe(true);
    expect(isLatexEditor({ document: { languageId: "bibtex", uri: { path: "/refs.bib" } } })).toBe(
      false,
    );
  });
});

describe("isBibDocument", () => {
  it("matches bibtex languageId and .bib paths on local and virtual URIs", () => {
    expect(isBibDocument({ languageId: "bibtex", fileName: "Untitled-1" })).toBe(true);
    expect(
      isBibDocument({ languageId: "plaintext", uri: { path: "/bib/references.bib" }, fileName: "" }),
    ).toBe(true);
    expect(isBibDocument({ languageId: "plaintext", fileName: "REFS.BIB" })).toBe(true);
    expect(isBibDocument({ languageId: "latex", uri: { path: "/main.tex" } })).toBe(false);
    expect(isBibDocument({ languageId: "plaintext", uri: { path: "/bib" } })).toBe(false);
  });
});
