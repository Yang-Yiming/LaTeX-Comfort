import { describe, expect, it } from "vitest";
import { diffHunks } from "./diff";
import { guardLatexHunks } from "./latex-guard";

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
    const original = "See $x + y$ and \\cite{smith2024}.";
    const proposed = "See $x + z$ and \\cite{jones2024}.";
    const hunks = diffHunks(original, proposed);
    const result = guardLatexHunks(original, hunks, "rewrite");

    expect(result.hunks.every((h) => !h.heldReason)).toBe(true);
    expect(result.defaultSelectedIds.size).toBe(result.hunks.length);
  });
});
