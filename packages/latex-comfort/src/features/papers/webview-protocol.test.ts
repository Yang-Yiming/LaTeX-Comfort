import { describe, expect, it } from "vitest";
import { parsePapersWebviewMessage } from "./webview-protocol";

describe("parsePapersWebviewMessage", () => {
  it("accepts valid item, filter, sort, location, and add messages", () => {
    expect(parsePapersWebviewMessage({ type: "ready" })).toEqual({ type: "ready" });
    expect(parsePapersWebviewMessage({ type: "insertCitation", key: "smith2024" })).toEqual({
      type: "insertCitation",
      key: "smith2024",
    });
    expect(parsePapersWebviewMessage({ type: "renameKey", key: " smith2024 " })).toEqual({
      type: "renameKey",
      key: "smith2024",
    });
    expect(parsePapersWebviewMessage({ type: "openEntry", line: 14 })).toEqual({
      type: "openEntry",
      line: 14,
    });
    expect(parsePapersWebviewMessage({ type: "openLocation", file: "main.tex", line: 8 })).toEqual({
      type: "openLocation",
      file: "main.tex",
      line: 8,
    });
    expect(parsePapersWebviewMessage({ type: "setFilter", filter: "cited" })).toEqual({
      type: "setFilter",
      filter: "cited",
    });
    expect(parsePapersWebviewMessage({ type: "setSort", sort: "year" })).toEqual({
      type: "setSort",
      sort: "year",
    });
    expect(
      parsePapersWebviewMessage({
        type: "confirmAdd",
        bibtex: "@article{k, title={T}}",
        key: "k",
        insertAfter: true,
      }),
    ).toEqual({
      type: "confirmAdd",
      bibtex: "@article{k, title={T}}",
      key: "k",
      insertAfter: true,
    });
  });

  it("rejects malformed or unknown messages", () => {
    expect(parsePapersWebviewMessage(null)).toBeNull();
    expect(parsePapersWebviewMessage({ type: "unknown" })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "insertCitation", key: "  " })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "renameKey", key: "  " })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "openEntry" })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "openLocation", file: "a.tex", line: 0 })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "setFilter", filter: "all-bad" })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "setSort", sort: "random" })).toBeNull();
    expect(parsePapersWebviewMessage({ type: "confirmAdd", bibtex: "x", key: "k" })).toBeNull();
  });
});
