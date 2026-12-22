import { describe, expect, it } from "vitest";
import { escapeSnippetPlaceholder, escapeSnippetText } from "./escape";

/**
 * Minimal faithful model of VS Code's TextMate SnippetParser (`snippetParser.ts`)
 * used to verify round-trip rendering of generated snippet strings.
 */
function renderVscodeSnippet(template: string): {
  text: string;
  placeholders: Array<{ index: number; value: string }>;
  unescapedVariables: string[];
} {
  const placeholders: Array<{ index: number; value: string }> = [];
  const unescapedVariables: string[] = [];

  function parseSegment(start: number, stopAtBrace: boolean): { text: string; next: number } {
    let out = "";
    let i = start;
    while (i < template.length) {
      const ch = template[i]!;
      if (stopAtBrace && ch === "}") {
        return { text: out, next: i + 1 };
      }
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
        const placeholderMatch = /^\$\{(\d+):/.exec(rest);
        if (placeholderMatch) {
          const index = Number(placeholderMatch[1]);
          const inner = parseSegment(i + placeholderMatch[0].length, true);
          placeholders.push({ index, value: inner.text });
          out += inner.text;
          i = inner.next;
          continue;
        }
        const simpleTabstop = /^\$(\d+)|\$\{(\d+)\}/.exec(rest);
        if (simpleTabstop) {
          const index = Number(simpleTabstop[1] ?? simpleTabstop[2]);
          placeholders.push({ index, value: "" });
          i += simpleTabstop[0].length;
          continue;
        }
        const varMatch = /^\$([A-Za-z_][A-Za-z0-9_]*)|\$\{([A-Za-z_][A-Za-z0-9_]*)(?::[^}]*)?\}/.exec(rest);
        if (varMatch) {
          unescapedVariables.push(varMatch[1] ?? varMatch[2] ?? "");
          i += varMatch[0].length;
          continue;
        }
      }
      out += ch;
      i += 1;
    }
    return { text: out, next: i };
  }

  return { text: parseSegment(0, false).text, placeholders, unescapedVariables };
}

describe("VS Code snippet escaping", () => {
  it("escapes backslashes and dollar signs for top-level literal text without adding stray brace escapes", () => {
    const raw = "\\begin{table} A & \\$5 & $x_1$ & \\{ok\\} \\\\";
    const escaped = escapeSnippetText(raw);
    expect(escaped).toBe("\\\\begin{table} A & \\\\\\$5 & \\$x_1\\$ & \\\\{ok\\\\} \\\\\\\\");

    const rendered = renderVscodeSnippet(escaped);
    expect(rendered.text).toBe(raw);
    expect(rendered.placeholders).toEqual([]);
    expect(rendered.unescapedVariables).toEqual([]);
  });

  it("escapes backslashes, dollar signs, and closing braces inside placeholder defaults", () => {
    const defaultValue = "cost $1} \\path\\";
    const snippet = `\\caption{\${1:${escapeSnippetPlaceholder(defaultValue)}}}`;
    const rendered = renderVscodeSnippet(snippet);

    expect(rendered.text).toBe(`\\caption{${defaultValue}}`);
    expect(rendered.placeholders).toEqual([{ index: 1, value: defaultValue }]);
    expect(rendered.unescapedVariables).toEqual([]);
  });
});
