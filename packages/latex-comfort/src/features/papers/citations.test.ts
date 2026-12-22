import { describe, expect, it } from "vitest";
import {
  citationCompletionContext,
  citationKeyAtPosition,
  citationKeyRenameRanges,
  citationOccurrences,
  citationRanges,
  citationUseCounts,
  renameCitationKeyInTex,
} from "./citations";

describe("citation completion context", () => {
  it("finds the current key fragment inside a cite command", () => {
    expect(citationCompletionContext("Text \\cite{atten")).toEqual({
      query: "atten",
      replaceFrom: 11,
      existingKeys: new Set(),
    });
  });

  it("keeps prior keys in the same citation command", () => {
    expect(citationCompletionContext("\\citep[see][p. 2]{vaswani2017attention, att")).toEqual({
      query: "att",
      replaceFrom: 40,
      existingKeys: new Set(["vaswani2017attention"]),
    });
  });

  it("ignores text outside a citation command", () => {
    expect(citationCompletionContext("Attention is all you need")).toBeNull();
  });

  it("ignores commented citation commands and handles trailing spaces in replaceFrom", () => {
    expect(citationCompletionContext("% \\cite{atten")).toBeNull();
    expect(citationCompletionContext("\\\\cite{atten")).toBeNull();
    expect(citationCompletionContext("See \\cite{ smi ")).toEqual({
      query: "smi",
      replaceFrom: 11,
      existingKeys: new Set(),
    });
  });

  it("supports spaces before braces and BibLaTeX multi-cite completions", () => {
    expect(citationCompletionContext("See \\citep [p. 2] {att")).toEqual({
      query: "att",
      replaceFrom: 19,
      existingKeys: new Set(),
    });
    expect(citationCompletionContext("\\parencites[p. 1]{a}[p. 2]{b, att")).toEqual({
      query: "att",
      replaceFrom: 30,
      existingKeys: new Set(["b"]),
    });
    expect(citationCompletionContext("\\parencites(See){att")).toEqual({
      query: "att",
      replaceFrom: 17,
      existingKeys: new Set(),
    });
  });
});

describe("citation keys", () => {
  it("finds the key under the cursor", () => {
    const source = "See \\cite{vaswani2017attention} and \\citep{he2016deep}.";
    expect(citationKeyAtPosition(source, source.indexOf("vaswani") + 3)).toMatchObject({
      key: "vaswani2017attention",
    });
    expect(citationKeyAtPosition(source, source.indexOf("he2016") + 1)).toMatchObject({
      key: "he2016deep",
    });
  });

  it("counts real citations but not nocite or comments", () => {
    const source = [
      "\\cite{vaswani2017attention, he2016deep}",
      "\\nocite{vaswani2017attention}",
      "% \\cite{unused}",
      "\\citep{he2016deep}",
    ].join("\n");

    expect([...citationUseCounts(source)]).toEqual([
      ["vaswani2017attention", 1],
      ["he2016deep", 2],
    ]);
  });

  it("collects file, line, and snippet occurrences while skipping nocite", () => {
    const source = [
      "Intro \\cite{vaswani2017attention}.",
      "\\nocite{vaswani2017attention}",
      "Also see \\citep{he2016deep, vaswani2017attention}.",
    ].join("\n");
    const occurrences = citationOccurrences(source, "sections/intro.tex");
    expect(occurrences.get("vaswani2017attention")).toEqual([
      { file: "sections/intro.tex", line: 1, snippet: "Intro \\cite{vaswani2017attention}." },
      { file: "sections/intro.tex", line: 3, snippet: "Also see \\citep{he2016deep, vaswani2017attention}." },
    ]);
    expect(occurrences.get("he2016deep")).toEqual([
      { file: "sections/intro.tex", line: 3, snippet: "Also see \\citep{he2016deep, vaswani2017attention}." },
    ]);
  });

  it("scans optional spaces, starred commands, BibLaTeX multi-cite, and inline % comments with exact offsets", () => {
    const source = [
      "See \\cite {alpha} and \\citep* [see] [p. 4] {beta}.",
      "Multi \\cites{gamma}{delta} and \\parencites(Compare)[p. 1]{alpha}[p. 2]{epsilon, beta}.",
      "Inline \\autocite{",
      "  alpha, % comment with fake, } brace",
      "  % commentedOut,",
      "  beta % trailing note",
      "}.",
      "Escaped \\\\cite{notreal} and 100\\% \\textcites{alpha}{gamma} and \\\\\\cite{delta}.",
      "\\nocite{alpha}\\nocite{*}",
      "\\cites{beta}",
      "",
      "{notACitation}",
    ].join("\n");

    const ranges = citationRanges(source);
    expect(ranges.map((r) => [r.command, r.key, source.slice(r.start, r.end)])).toEqual([
      ["cite", "alpha", "alpha"],
      ["citep", "beta", "beta"],
      ["cites", "gamma", "gamma"],
      ["cites", "delta", "delta"],
      ["parencites", "alpha", "alpha"],
      ["parencites", "epsilon", "epsilon"],
      ["parencites", "beta", "beta"],
      ["autocite", "alpha", "alpha"],
      ["autocite", "beta", "beta"],
      ["textcites", "alpha", "alpha"],
      ["textcites", "gamma", "gamma"],
      ["cite", "delta", "delta"],
      ["nocite", "alpha", "alpha"],
      ["cites", "beta", "beta"],
    ]);
  });
});

describe("citation key rename in LaTeX", () => {
  it("renames matching keys across cite variants, multi-cite, nocite, and inline comments while preserving everything else", () => {
    const source = [
      "Prose mentions oldKey and oldKey2.",
      "Standard \\cite{oldKey, other, oldKey2} and \\citep* [see][p. 2] {OldKey}.",
      "Multi \\parencites[p. 1]{oldKey}[p. 2]{other, oldKey} and \\autocites{other}{oldKey}.",
      "Multiline \\cite{",
      "  oldKey, % keep oldKey in comment",
      "  other",
      "}.",
      "\\nocite{oldKey}",
      "\\nocite{*}",
      "% \\cite{oldKey}",
      "Repeated \\cite{oldKey, oldKey}.",
    ].join("\r\n");

    const expected = [
      "Prose mentions oldKey and oldKey2.",
      "Standard \\cite{newKey, other, oldKey2} and \\citep* [see][p. 2] {newKey}.",
      "Multi \\parencites[p. 1]{newKey}[p. 2]{other, newKey} and \\autocites{other}{newKey}.",
      "Multiline \\cite{",
      "  newKey, % keep oldKey in comment",
      "  other",
      "}.",
      "\\nocite{newKey}",
      "\\nocite{*}",
      "% \\cite{oldKey}",
      "Repeated \\cite{newKey, newKey}.",
    ].join("\r\n");

    const renameRanges = citationKeyRenameRanges(source, "oldKey");
    expect(renameRanges).toHaveLength(9);
    expect(renameCitationKeyInTex(source, "oldKey", "newKey")).toBe(expected);
  });

  it("leaves source untouched when key is absent or empty", () => {
    const source = "See \\cite{other2024} and \\nocite{*}.";
    expect(citationKeyRenameRanges(source, "missing")).toEqual([]);
    expect(citationKeyRenameRanges(source, "   ")).toEqual([]);
    expect(renameCitationKeyInTex(source, "missing", "newKey")).toBe(source);
  });
});
