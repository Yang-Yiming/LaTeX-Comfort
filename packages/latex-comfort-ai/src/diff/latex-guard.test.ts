import { describe, expect, it } from "vitest";
import { diffHunks } from "./diff";
import {
  extractCustomMacros,
  extractCustomMacrosFromSources,
  guardLatexHunks,
  hasDocumentClass,
  protectedLatexSpans,
} from "./latex-guard";

describe("extractCustomMacros", () => {
  it("extracts macros from all supported definition forms in braced and bare syntax", () => {
    const preamble = [
      "\\documentclass{article}",
      "\\newcommand{\\R}{\\mathbb{R}}",
      "\\newcommand*{\\RR}{\\mathbb{R}}",
      "\\newcommand\\E{\\mathbb{E}}",
      "\\newcommand*\\Var{\\mathrm{Var}}",
      "\\renewcommand{\\vec}[1]{\\mathbf{#1}}",
      "\\renewcommand*\\oldNorm[1]{\\|#1\\|}",
      "\\providecommand{\\eps}{\\varepsilon}",
      "\\providecommand*\\Prob{\\mathbb{P}}",
      "\\DeclareMathOperator{\\tr}{tr}",
      "\\DeclareMathOperator*{\\argmin}{arg\\,min}",
      "\\def\\mydef#1{\\textbf{#1}}",
      "\\gdef\\mygdef{global}",
      "\\edef\\myedef{expanded}",
      "\\xdef\\myxdef{globalexpanded}",
      "\\NewDocumentCommand{\\docCmd}{m}{\\emph{#1}}",
      "\\NewDocumentCommand\\docCmdBare{m}{\\emph{#1}}",
      "\\RenewDocumentCommand{\\reDocCmd}{O{} m}{#1#2}",
      "\\ProvideDocumentCommand{\\provDocCmd}{m}{#1}",
      "\\DeclareDocumentCommand{\\declDocCmd}{m}{#1}",
      "\\DeclareRobustCommand{\\robCmd}[1]{\\textsf{#1}}",
      "\\DeclareRobustCommand*\\robCmdBare[1]{\\textsf{#1}}",
      "\\DeclarePairedDelimiter{\\abs}{\\lvert}{\\rvert}",
      "\\DeclarePairedDelimiter*{\\norm}{\\lVert}{\\rVert}",
      "\\newcommand{\\@internal}{internal}",
    ].join("\n");

    const macros = extractCustomMacros(preamble);

    for (const expected of [
      "\\R",
      "\\RR",
      "\\E",
      "\\Var",
      "\\vec",
      "\\oldNorm",
      "\\eps",
      "\\Prob",
      "\\tr",
      "\\argmin",
      "\\mydef",
      "\\mygdef",
      "\\myedef",
      "\\myxdef",
      "\\docCmd",
      "\\docCmdBare",
      "\\reDocCmd",
      "\\provDocCmd",
      "\\declDocCmd",
      "\\robCmd",
      "\\robCmdBare",
      "\\abs",
      "\\norm",
      "\\@internal",
    ]) {
      expect(macros).toContain(expected);
    }
  });

  it("ignores commented-out definitions while preserving escaped percent signs", () => {
    const source = [
      "% \\newcommand{\\commentedOut}{1}",
      "%% \\DeclareMathOperator{\\doubleComment}{op}",
      "\\newcommand{\\pct}{100\\%} % \\newcommand{\\trailingComment}{2}",
      "line \\\\ % \\def\\afterBreak{3}",
      "line \\\\% \\def\\afterTightBreak{4}",
      "\\define\\notADef{x}",
      "\\ifdef\\alsoNotADef{x}",
      "\\\\newcommand{\\escapedLineBreak}{x}",
      "\\\\\\newcommand{\\afterLineBreak}{x}",
    ].join("\n");

    const macros = extractCustomMacros(source);
    expect(macros).toEqual(["\\afterLineBreak", "\\pct"]);
  });

  it("deduplicates and sorts macros longest-first", () => {
    const source = [
      "\\newcommand{\\R}{\\mathbb{R}}",
      "\\newcommand{\\RR}{\\mathbb{R}^2}",
      "\\renewcommand{\\R}{\\mathbf{R}}",
      "\\DeclareMathOperator*{\\argmin}{arg\\,min}",
      "\\newcommand{\\E}{\\mathbb{E}}",
    ].join("\n");

    const macros = extractCustomMacros(source);
    expect(macros).toEqual(["\\argmin", "\\RR", "\\E", "\\R"]);
    expect(macros.indexOf("\\RR")).toBeLessThan(macros.indexOf("\\R"));
  });

  it("merges and deduplicates macros across multiple sources", () => {
    const merged = extractCustomMacrosFromSources([
      "\\newcommand{\\R}{\\mathbb{R}}",
      "\\newcommand{\\RR}{\\mathbb{R}}\n\\renewcommand{\\R}{\\mathbf{R}}",
    ]);
    expect(merged).toEqual(["\\RR", "\\R"]);
  });

  it("detects \\documentclass while ignoring commented-out lines", () => {
    expect(hasDocumentClass("\\documentclass[11pt]{article}\n\\begin{document}")).toBe(true);
    expect(hasDocumentClass("% \\documentclass{article}\n\\section{Intro}")).toBe(false);
    expect(hasDocumentClass("\\section{Subfile only}")).toBe(false);
  });
});

describe("guardLatexHunks", () => {
  it("holds hunks touching math, citations, labels/refs, environments, and comments in proofread/polish", () => {
    const original = [
      "This are wrong in $x + y$ and \\cite{smith2024}.",
      "See \\ref{sec:intro}. % keep note",
      "\\begin{equation}",
      "a = b",
      "\\end{equation}",
    ].join("\n");
    const proposed = [
      "This is right in $x + z$ and \\cite{jones2024}.",
      "See \\ref{sec:other}. % changed note",
      "\\begin{align}",
      "a = b",
      "\\end{align}",
    ].join("\n");

    const hunks = diffHunks(original, proposed);
    const result = guardLatexHunks(original, hunks, "polish");

    const proseHunk = result.hunks.find((h) => original.slice(h.from, h.to) === "are");
    expect(proseHunk?.heldReason).toBeUndefined();
    expect(result.defaultSelectedIds.has(proseHunk!.id)).toBe(true);

    const held = result.hunks.filter((h) => h.heldReason);
    expect(held.length).toBeGreaterThanOrEqual(4);
    for (const h of held) {
      expect(result.defaultSelectedIds.has(h.id)).toBe(false);
    }
  });

  it("does not hold hunks in explicit rewrite mode", () => {
    const original = "See $x + y$, \\cite{smith2024}, and \\mycmd{x}.";
    const proposed = "See $x + z$, \\cite{jones2024}, and \\textbf{x}.";
    const hunks = diffHunks(original, proposed);
    const result = guardLatexHunks(original, hunks, "rewrite", {
      customMacros: ["\\mycmd"],
    });

    expect(result.hunks.every((h) => !h.heldReason)).toBe(true);
    expect(result.defaultSelectedIds.size).toBe(result.hunks.length);
  });

  it("guards custom macros without false-matching longer control sequences", () => {
    const spans = protectedLatexSpans("Use \\R^n, \\R{x}, \\Re, and \\RR.", {
      customMacros: ["\\R"],
    });
    expect(spans.map((s) => "Use \\R^n, \\R{x}, \\Re, and \\RR.".slice(s.from, s.to))).toEqual([
      "\\R",
      "\\R",
    ]);
    expect(spans.every((s) => s.reason === "Touches custom LaTeX macro")).toBe(true);

    const bothSpans = protectedLatexSpans("Use \\R^n and \\RR.", {
      customMacros: ["\\R", "\\RR"],
    });
    expect(bothSpans.map((s) => "Use \\R^n and \\RR.".slice(s.from, s.to))).toEqual([
      "\\R",
      "\\RR",
    ]);

    const original = "This are \\Re and \\RR.";
    const proposed = "This is \\Im and \\SS.";
    const result = guardLatexHunks(original, diffHunks(original, proposed), "proofread", {
      customMacros: ["\\R"],
    });
    expect(result.hunks.every((h) => !h.heldReason)).toBe(true);
    expect(result.defaultSelectedIds.size).toBe(result.hunks.length);
  });

  it("holds deleting, renaming, or introducing custom macros while allowing nearby prose fixes", () => {
    const original = "This are \\mycmd{x} and \\RR in prose.";
    const proposed = "This is \\textbf{x} and in prose with \\othercmd.";
    const hunks = diffHunks(original, proposed);
    const result = guardLatexHunks(original, hunks, "polish", {
      customMacros: ["\\mycmd", "\\RR", "\\othercmd"],
    });

    const proseHunk = result.hunks.find((h) => original.slice(h.from, h.to) === "are");
    expect(proseHunk?.heldReason).toBeUndefined();
    expect(result.defaultSelectedIds.has(proseHunk!.id)).toBe(true);

    const renameHunk = result.hunks.find((h) => original.slice(h.from, h.to) === "\\mycmd");
    expect(renameHunk?.heldReason).toBe("Touches custom LaTeX macro");
    expect(result.defaultSelectedIds.has(renameHunk!.id)).toBe(false);

    const deleteHunk = result.hunks.find((h) => original.slice(h.from, h.to).includes("\\RR"));
    expect(deleteHunk?.heldReason).toBe("Touches custom LaTeX macro");
    expect(result.defaultSelectedIds.has(deleteHunk!.id)).toBe(false);

    const insertHunk = result.hunks.find((h) => h.insert.includes("\\othercmd"));
    expect(insertHunk?.heldReason).toBe("Touches custom LaTeX macro");
    expect(result.defaultSelectedIds.has(insertHunk!.id)).toBe(false);
  });

  it("protects inline math preceded by a LaTeX line break while ignoring escaped dollars", () => {
    const original = "foo \\\\$x$ and bar";
    const proposed = "foo \\\\$y$ and baz";
    const hunks = diffHunks(original, proposed);
    const result = guardLatexHunks(original, hunks, "proofread");

    const mathHunk = result.hunks.find((h) => original.slice(h.from, h.to) === "x");
    expect(mathHunk?.heldReason).toBe("Touches math expression");
    expect(result.defaultSelectedIds.has(mathHunk!.id)).toBe(false);

    const proseHunk = result.hunks.find((h) => original.slice(h.from, h.to) === "bar");
    expect(proseHunk?.heldReason).toBeUndefined();
    expect(result.defaultSelectedIds.has(proseHunk!.id)).toBe(true);

    // Escaped dollar is literal currency, not inline math
    const currencyOrig = "Costs \\$10 today.";
    const currencyProp = "Costs \\$20 today.";
    const currencyResult = guardLatexHunks(
      currencyOrig,
      diffHunks(currencyOrig, currencyProp),
      "proofread",
    );
    expect(currencyResult.hunks.every((h) => !h.heldReason)).toBe(true);

    // Line break optional spacing \\[1em] is not a display math delimiter
    const spacingOrig = "Line one \\\\[1em] bad word.";
    const spacingProp = "Line one \\\\[1em] good word.";
    const spacingResult = guardLatexHunks(
      spacingOrig,
      diffHunks(spacingOrig, spacingProp),
      "polish",
    );
    expect(spacingResult.hunks.every((h) => !h.heldReason)).toBe(true);
  });

  it("holds hunks inserting or deleting lone unmatched math delimiters", () => {
    for (const delim of ["\\[", "\\]", "\\(", "\\)"]) {
      const delOriginal = `Check ${delim} value`;
      const delProposed = "Check value";
      const delResult = guardLatexHunks(
        delOriginal,
        diffHunks(delOriginal, delProposed),
        "proofread",
      );
      expect(delResult.hunks.length).toBeGreaterThan(0);
      expect(delResult.hunks.every((h) => h.heldReason === "Alters protected LaTeX command or math delimiter")).toBe(true);
      expect(delResult.defaultSelectedIds.size).toBe(0);

      const insOriginal = "Check value";
      const insProposed = `Check ${delim} value`;
      const insResult = guardLatexHunks(
        insOriginal,
        diffHunks(insOriginal, insProposed),
        "polish",
      );
      expect(insResult.hunks.length).toBeGreaterThan(0);
      expect(insResult.hunks.every((h) => h.heldReason === "Alters protected LaTeX command or math delimiter")).toBe(true);
      expect(insResult.defaultSelectedIds.size).toBe(0);
    }
  });
});
