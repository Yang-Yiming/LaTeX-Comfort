import { describe, expect, it } from "vitest";
import {
  appendEntryText,
  citationText,
  findBibtexKeyRange,
  insertCitationText,
  normalizeCiteCommand,
  renameBibtexKey,
  validateCitationKey,
} from "./edit";

describe("bibliography editing", () => {
  it("appends one entry and preserves CRLF", () => {
    expect(appendEntryText("@misc{a}\r\n", "@misc{b}\r\n")).toBe("@misc{a}\r\n\r\n@misc{b}\r\n");
  });

  it("writes the first entry with the requested newline style", () => {
    expect(appendEntryText("", "@misc{a}\r\n")).toBe("@misc{a}\r\n");
    expect(appendEntryText("", "@misc{a}\n")).toBe("@misc{a}\n");
  });

  it("rejects an entry whose key already exists", () => {
    expect(() => appendEntryText("@misc{a}\n", "@misc{A}\n")).toThrow(/already exists/i);
  });

  it("requires exactly one entry", () => {
    expect(() => appendEntryText("", "")).toThrow(/exactly one/i);
    expect(() => appendEntryText("", "@misc{a}\n@misc{b}\n")).toThrow(/exactly one/i);
  });
});

describe("citation command normalization", () => {
  it("normalizes valid commands with optional leading backslash and star", () => {
    expect(normalizeCiteCommand()).toBe("cite");
    expect(normalizeCiteCommand("")).toBe("cite");
    expect(normalizeCiteCommand("   ")).toBe("cite");
    expect(normalizeCiteCommand("citep")).toBe("citep");
    expect(normalizeCiteCommand("  \\citet  ")).toBe("citet");
    expect(normalizeCiteCommand("\\autocite")).toBe("autocite");
    expect(normalizeCiteCommand("citep*")).toBe("citep*");
    expect(normalizeCiteCommand("\\parencite*")).toBe("parencite*");
    expect(normalizeCiteCommand("cite@custom")).toBe("cite@custom");
  });

  it("falls back to cite for invalid commands", () => {
    expect(normalizeCiteCommand("\\")).toBe("cite");
    expect(normalizeCiteCommand("\\\\citep")).toBe("cite");
    expect(normalizeCiteCommand("cite p")).toBe("cite");
    expect(normalizeCiteCommand("cite{foo}")).toBe("cite");
    expect(normalizeCiteCommand("citep**")).toBe("cite");
    expect(normalizeCiteCommand("*cite")).toBe("cite");
    expect(normalizeCiteCommand("cite-p")).toBe("cite");
    expect(normalizeCiteCommand("123")).toBe("cite");
  });
});

describe("citation insertion", () => {
  it("builds a cite command using default or custom command", () => {
    expect(citationText("vaswani2017attention")).toBe("\\cite{vaswani2017attention}");
    expect(citationText("vaswani2017attention", "citep")).toBe("\\citep{vaswani2017attention}");
    expect(citationText("vaswani2017attention", "\\citet*")).toBe("\\citet*{vaswani2017attention}");
    expect(citationText("vaswani2017attention", "bad command")).toBe("\\cite{vaswani2017attention}");
  });

  it("inserts a citation at the caret", () => {
    expect(insertCitationText("Text here.", {
      start: { line: 0, character: 5 },
      end: { line: 0, character: 5 },
    }, "a")).toBe("Text \\cite{a}here.");
    expect(insertCitationText("Text here.", {
      start: { line: 0, character: 5 },
      end: { line: 0, character: 5 },
    }, "a", "\\autocite")).toBe("Text \\autocite{a}here.");
  });

  it("replaces the active selection", () => {
    expect(insertCitationText("Text old here.", {
      start: { line: 0, character: 5 },
      end: { line: 0, character: 8 },
    }, "a")).toBe("Text \\cite{a} here.");
    expect(insertCitationText("Text old here.", {
      start: { line: 0, character: 5 },
      end: { line: 0, character: 8 },
    }, "a", "citep*")).toBe("Text \\citep*{a} here.");
  });
});

describe("citation key validation and lookup", () => {
  it("validates candidate citation keys", () => {
    const existing = ["Vaswani2017", "he2016deep"];

    expect(validateCitationKey("attention2017", "Vaswani2017", existing)).toBeUndefined();
    expect(validateCitationKey("vaswani:2017_attention-v2", "Vaswani2017", existing)).toBeUndefined();
    expect(validateCitationKey("10.1038/nature14539", "Vaswani2017", existing)).toBeUndefined();
    // Case-only rename of the same key is allowed
    expect(validateCitationKey("vaswani2017", "Vaswani2017", existing)).toBeUndefined();
  });

  it("rejects empty, unchanged, invalid, and colliding keys", () => {
    const existing = ["Vaswani2017", "he2016deep"];

    expect(validateCitationKey("", "Vaswani2017", existing)).toMatch(/enter a citation key/i);
    expect(validateCitationKey("   ", "Vaswani2017", existing)).toMatch(/enter a citation key/i);
    expect(validateCitationKey("*", "Vaswani2017", existing)).toMatch(/cannot be/i);
    expect(validateCitationKey("Vaswani2017", "Vaswani2017", existing)).toMatch(/different/i);
    expect(validateCitationKey(" Vaswani2017 ", "Vaswani2017", existing)).toMatch(/different/i);
    expect(validateCitationKey("he2016deep", "Vaswani2017", existing)).toMatch(/already exists/i);
    expect(validateCitationKey("HE2016DEEP", "Vaswani2017", existing)).toMatch(/already exists/i);

    for (const bad of [
      "a b",
      "a\tb",
      "a,b",
      "a{b",
      "a}b",
      "a(b",
      "a)b",
      "a=b",
      "a%b",
      "a\\b",
      "a~b",
      "a#b",
      'a"b',
    ]) {
      expect(validateCitationKey(bad, "Vaswani2017", existing)).toBeTruthy();
    }
  });

  it("detects collision on case-only rename when duplicate entries already exist", () => {
    const duplicated = ["Vaswani2017", "vaswani2017", "he2016deep"];
    expect(validateCitationKey("vaswani2017", "Vaswani2017", duplicated)).toMatch(/already exists/i);
    expect(validateCitationKey("vaswani2017b", "Vaswani2017", duplicated)).toBeUndefined();
  });

  it("finds exact key ranges in multi-entry files even with unrelated syntax errors", () => {
    const source = [
      "@article{first2020,",
      "  title = {First}",
      "}",
      "",
      "@article{broken2021, title = {Unclosed",
      "",
      "@inproceedings(  target2022 ,",
      "  title = {Target}",
      ")",
    ].join("\r\n");

    const found = findBibtexKeyRange(source, "target2022");
    expect(found).toBeDefined();
    expect(found?.key).toBe("target2022");
    expect(found?.line).toBe(7);
    expect(source.slice(found!.from, found!.to)).toBe("target2022");
    expect(findBibtexKeyRange(source, "missing")).toBeUndefined();
    expect(findBibtexKeyRange(source, "   ")).toBeUndefined();
  });

  it("prefers preferredLine when duplicate keys exist", () => {
    const source = [
      "@misc{dup, title={One}}",
      "@misc{other, title={Two}}",
      "@misc{dup, title={Three}}",
    ].join("\n");

    const first = findBibtexKeyRange(source, "dup", 1);
    const second = findBibtexKeyRange(source, "dup", 3);

    expect(first?.line).toBe(1);
    expect(second?.line).toBe(3);
    expect(source.slice(first!.from, first!.to)).toBe("dup");
    expect(source.slice(second!.from, second!.to)).toBe("dup");
    expect(second!.from).toBeGreaterThan(first!.to);
  });
});

describe("bibtex key updates", () => {
  it("renames only the entry key", () => {
    const source = "@article{old, title={A Paper}, author={Ada Lovelace}}\n";

    expect(renameBibtexKey(source, "new")).toBe("@article{new, title={A Paper}, author={Ada Lovelace}}\n");
  });

  it("requires exactly one entry", () => {
    expect(() => renameBibtexKey("@misc{a}\n@misc{b}\n", "c")).toThrow(/exactly one/i);
  });
});
