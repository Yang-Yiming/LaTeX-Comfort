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

  it("keeps CSV parsing when quoted cells contain tabs", () => {
    const csv = [
      "Method,Note,Score",
      'Baseline,"uses\ttab",81.5',
      'Ours,"col1\tcol2",92.3',
    ].join("\n");

    expect(parseDelimitedTable(csv)).toEqual([
      ["Method", "Note", "Score"],
      ["Baseline", "uses\ttab", "81.5"],
      ["Ours", "col1\tcol2", "92.3"],
    ]);
    expect(parseDelimitedTable('"a\tb",c')).toEqual([["a\tb", "c"]]);
  });

  it("parses TSV with commas or mid-field quote marks inside values", () => {
    const tsv = [
      "Item\tPrice\tNote",
      '27" Monitor\t1,200\tFast, bright',
      '32" Monitor\t1,800\tWide',
    ].join("\n");

    expect(parseDelimitedTable(tsv)).toEqual([
      ["Item", "Price", "Note"],
      ['27" Monitor', "1,200", "Fast, bright"],
      ['32" Monitor', "1,800", "Wide"],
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

  it("escapes backslashes and dollar signs for VS Code SnippetString while preserving tabstops", () => {
    const rows = [
      ["Metric", "Formula", "Cost", "Note"],
      ["Alpha", "$x_1$ & $1 + 2$", "$100", "{ok} & 50%"],
    ];

    const plain = tableToBooktabsLatex(rows);
    const snippet = tableToBooktabsLatex(rows, { asSnippet: true });

    // Row terminators `\\` must be escaped to `\\\\` so VS Code does not collapse them to `\`.
    expect(snippet).toContain("\\\\begin{table}[htbp]");
    expect(snippet).toContain("\\\\caption{${1:Table caption}}");
    expect(snippet).toContain("\\\\label{tab:${2:results}}");
    expect(snippet).toContain("Metric & Formula & Cost & Note \\\\\\\\");
    // Escaped LaTeX `\$` becomes `\\\$`, inline math `$...$` becomes `\$...\$`, and `\{ok\}` becomes `\\{ok\\}`.
    expect(snippet).toContain("\\\\\\$100");
    expect(snippet).toContain("\\$x_1\\$ \\\\& \\$1 + 2\\$");
    expect(snippet).toContain("\\\\{ok\\\\} \\\\& 50\\\\% \\\\\\\\");

    // Simulate VS Code SnippetParser unescaping + placeholder expansion and confirm exact match with plain LaTeX.
    const rendered = simulateSnippetRender(snippet);
    expect(rendered).toBe(plain);
  });

  it("escapes custom caption and label text in snippet mode", () => {
    const rows = [
      ["A", "B"],
      ["1", "2"],
    ];
    const snippet = tableToBooktabsLatex(rows, {
      caption: "Cost ($USD) \\& Notes",
      label: "cost$1",
      asSnippet: true,
    });

    expect(snippet).toContain("\\\\caption{Cost (\\$USD) \\\\& Notes}");
    expect(snippet).toContain("\\\\label{tab:cost\\$1}");
    expect(simulateSnippetRender(snippet)).toBe(
      tableToBooktabsLatex(rows, {
        caption: "Cost ($USD) \\& Notes",
        label: "cost$1",
      }),
    );
  });
});

function simulateSnippetRender(template: string): string {
  function parse(start: number, stopAtBrace: boolean): { text: string; next: number } {
    let out = "";
    let i = start;
    while (i < template.length) {
      const ch = template[i]!;
      if (stopAtBrace && ch === "}") return { text: out, next: i + 1 };
      if (ch === "\\") {
        const nextCh = template[i + 1];
        if (nextCh === "\\" || nextCh === "$" || nextCh === "}") {
          out += nextCh;
          i += 2;
          continue;
        }
        out += "\\";
        i += 1;
        continue;
      }
      if (ch === "$") {
        const rest = template.slice(i);
        const placeholder = /^\$\{\d+:/.exec(rest);
        if (placeholder) {
          const inner = parse(i + placeholder[0].length, true);
          out += inner.text;
          i = inner.next;
          continue;
        }
        const tabstopOrVar = /^\$(?:\d+|[A-Za-z_]\w*)|\$\{(?:\d+|[A-Za-z_]\w*)\}/.exec(rest);
        if (tabstopOrVar) {
          i += tabstopOrVar[0].length;
          continue;
        }
      }
      out += ch;
      i += 1;
    }
    return { text: out, next: i };
  }
  return parse(0, false).text;
}
