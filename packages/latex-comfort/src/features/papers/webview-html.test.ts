import { describe, expect, it } from "vitest";
import { papersWebviewHtml } from "./webview-html";

describe("papersWebviewHtml", () => {
  it("renders a strict CSP and escapes attributes including dollar signs", () => {
    const html = papersWebviewHtml({
      cspSource: "vscode-webview://123",
      scriptUri: "vscode-webview://123/dist/$&/papers-webview.js",
      styleUri: "vscode-webview://123/dist/papers-webview.css",
      nonce: "abc123",
    });

    expect(html).toContain(
      "default-src 'none'; style-src vscode-webview://123; script-src 'nonce-abc123';",
    );
    expect(html).toContain('src="vscode-webview://123/dist/$&amp;/papers-webview.js"');
    expect(html).toContain('<script nonce="abc123"');
  });
});
