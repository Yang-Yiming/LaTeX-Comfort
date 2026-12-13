import { describe, expect, it } from "vitest";
import {
  escapeLatexTableCell,
  inferColumnAlignment,
  parseDelimitedTable,
  tableToBooktabsLatex,
} from "./convert";

describe("table conversion", () => {
  it("parses CSV with quoted commas and escaped quotes", () => {
    const csv = [
      'Method,"Score, %",Note',
      'Baseline,81.5,"Uses ""fast"" mode"',
      "Ours,92.3,Best",
    ].join("\n");

    expect(parseDelimitedTable(csv)).toEqual([
      ["Method", "Score, %", "Note"],
      ["Baseline", "81.5", 'Uses "fast" mode'],
      ["Ours", "92.3", "Best"],
    ]);
  });

  it("parses TSV and Markdown pipe tables and ignores non-tabular prose", () => {
    expect(parseDelimitedTable("Model\tAcc\nGPT\t90.1%")).toEqual([
      ["Model", "Acc"],
      ["GPT", "90.1%"],
    ]);
    expect(
      parseDelimitedTable("| Name | Value |\n| :--- | ---: |\n| A | 12 |"),
    ).toEqual([
      ["Name", "Value"],
      ["A", "12"],
    ]);
    expect(parseDelimitedTable("Just a normal paragraph.")).toEqual([]);
  });

  it("escapes special characters while preserving inline math and infers numeric alignment", () => {
    expect(escapeLatexTableCell("100% & $x_1$ #1")).toBe("100\\% \\& $x_1$ \\#1");
    const rows = [
      ["Model", "F1", "Latency"],
      ["A", "91.2%", "12.4"],
      ["B", "93.0%", "10.1"],
    ];
    expect(inferColumnAlignment(rows)).toBe("lrr");
    const latex = tableToBooktabsLatex(rows, { caption: "Results", label: "main" });
    expect(latex).toContain("\\begin{tabular}{lrr}");
    expect(latex).toContain("\\toprule");
    expect(latex).toContain("A & 91.2\\% & 12.4 \\\\");
    expect(latex).toContain("\\bottomrule");
  });
});
