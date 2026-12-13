import { describe, expect, it } from "vitest";
import { dedupeLabels, extractLabels, refCompletionContext } from "./labels";

describe("refCompletionContext", () => {
  it("matches common ref commands and optional arguments", () => {
    expect(refCompletionContext(String.raw`See \ref{`)).toEqual({
      query: "",
      replaceFrom: 9,
      existingKeys: new Set(),
    });
    expect(refCompletionContext(String.raw`See \ref{sec:in`)).toEqual({
      query: "sec:in",
      replaceFrom: 9,
      existingKeys: new Set(),
    });
    expect(refCompletionContext(String.raw`Eq. \eqref{eq:1`)).toEqual({
      query: "eq:1",
      replaceFrom: 11,
      existingKeys: new Set(),
    });
    expect(refCompletionContext(String.raw`Page \pageref*{fig:`)).toEqual({
      query: "fig:",
      replaceFrom: 15,
      existingKeys: new Set(),
    });
    expect(refCompletionContext(String.raw`\hyperref[sec:intro]{sec:`)).toEqual({
      query: "sec:",
      replaceFrom: 21,
      existingKeys: new Set(),
    });
  });

  it("tracks existing keys in comma-separated references without eating leading space", () => {
    const before = String.raw`See \Cref{fig:a, fig:b`;
    expect(refCompletionContext(before)).toEqual({
      query: "fig:b",
      replaceFrom: before.length - "fig:b".length,
      existingKeys: new Set(["fig:a"]),
    });
  });

  it("ignores commented commands but allows escaped percent signs", () => {
    expect(refCompletionContext(String.raw`% \ref{sec:`)).toBeNull();
    expect(refCompletionContext(String.raw`100\% \ref{sec:`)).toEqual({
      query: "sec:",
      replaceFrom: 11,
      existingKeys: new Set(),
    });
  });

  it("returns null for non-ref commands, \\href, or closed braces", () => {
    expect(refCompletionContext(String.raw`\cite{smith2024`)).toBeNull();
    expect(refCompletionContext(String.raw`\href{https://example.com`)).toBeNull();
    expect(refCompletionContext(String.raw`\section{Intro`)).toBeNull();
    expect(refCompletionContext(String.raw`\ref{sec:intro} and `)).toBeNull();
  });
});

describe("extractLabels and dedupeLabels", () => {
  it("extracts standard and cleveref labels with 1-based line numbers", () => {
    const source = [
      String.raw`\section{Intro}\label{sec:intro}`,
      String.raw`% \label{sec:ignored}`,
      String.raw`100\% done \label[theorem]{thm:main} % trailing comment`,
      String.raw`\label{ eq:spaced }`,
      String.raw`\label{  }`,
    ].join("\n");

    expect(extractLabels(source, "main.tex")).toEqual([
      {
        key: "sec:intro",
        file: "main.tex",
        line: 1,
        preview: String.raw`\section{Intro}\label{sec:intro}`,
      },
      {
        key: "thm:main",
        file: "main.tex",
        line: 3,
        preview: String.raw`100\% done \label[theorem]{thm:main} % trailing comment`,
      },
      {
        key: "eq:spaced",
        file: "main.tex",
        line: 4,
        preview: String.raw`\label{ eq:spaced }`,
      },
    ]);
  });

  it("deduplicates by key keeping first occurrence and sorts alphabetically", () => {
    const deduped = dedupeLabels([
      { key: "sec:b", file: "b.tex", line: 5, preview: "first b" },
      { key: "eq:1", file: "a.tex", line: 2, preview: "eq" },
      { key: "sec:b", file: "c.tex", line: 9, preview: "second b" },
    ]);

    expect(deduped).toEqual([
      { key: "eq:1", file: "a.tex", line: 2, preview: "eq" },
      { key: "sec:b", file: "b.tex", line: 5, preview: "first b" },
    ]);
  });
});
