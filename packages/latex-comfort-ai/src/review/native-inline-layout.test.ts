import { describe, expect, it } from "vitest";
import {
  acceptLensTitle,
  hunkHoverMarkdown,
  inlineChangePreview,
  positionWithinSelection,
  rangeWithinSelection,
} from "./native-inline-layout";

describe("native inline layout", () => {
  it("maps original-text offsets back into the document", () => {
    expect(
      rangeWithinSelection(
        {
          start: { line: 3, character: 5 },
          end: { line: 5, character: 5 },
        },
        "one\ntwo\nthree",
        4,
        7,
      ),
    ).toEqual({
      start: { line: 4, character: 0 },
      end: { line: 4, character: 3 },
    });
  });

  it("keeps the first line offset for a single-line selection", () => {
    expect(
      rangeWithinSelection(
        {
          start: { line: 7, character: 12 },
          end: { line: 7, character: 22 },
        },
        "The quick fox",
        4,
        9,
      ),
    ).toEqual({
      start: { line: 7, character: 16 },
      end: { line: 7, character: 21 },
    });
  });

  it("maps offsets accurately across CRLF line endings without column drift", () => {
    const selection = {
      start: { line: 3, character: 5 },
      end: { line: 5, character: 5 },
    };
    const text = "one\r\ntwo\r\nthree";

    // Word on the second line ("two" is at offsets 5..8)
    expect(rangeWithinSelection(selection, text, 5, 8)).toEqual({
      start: { line: 4, character: 0 },
      end: { line: 4, character: 3 },
    });

    // Span crossing from line 1 through CRLF into line 3
    expect(rangeWithinSelection(selection, text, 0, text.length)).toEqual({
      start: { line: 3, character: 5 },
      end: { line: 5, character: 5 },
    });

    // Offset landing between \r and \n stays at the logical end of the line
    expect(positionWithinSelection(selection, text, 3)).toEqual({
      line: 3,
      character: 8,
    });
    expect(positionWithinSelection(selection, text, 4)).toEqual({
      line: 3,
      character: 8,
    });
    expect(positionWithinSelection(selection, text, 8)).toEqual({
      line: 4,
      character: 3,
    });
    expect(positionWithinSelection(selection, text, 9)).toEqual({
      line: 4,
      character: 3,
    });
    expect(positionWithinSelection(selection, text, 10)).toEqual({
      line: 5,
      character: 0,
    });
  });

  it("handles consecutive CRLF blank lines and leading CRLF", () => {
    const selection = {
      start: { line: 1, character: 4 },
      end: { line: 4, character: 1 },
    };
    const text = "\r\na\r\n\r\nb";

    expect(positionWithinSelection(selection, text, 0)).toEqual({
      line: 1,
      character: 4,
    });
    expect(positionWithinSelection(selection, text, 1)).toEqual({
      line: 1,
      character: 4,
    });
    expect(positionWithinSelection(selection, text, 2)).toEqual({
      line: 2,
      character: 0,
    });
    expect(positionWithinSelection(selection, text, 4)).toEqual({
      line: 2,
      character: 1,
    });
    expect(positionWithinSelection(selection, text, 5)).toEqual({
      line: 3,
      character: 0,
    });
    expect(positionWithinSelection(selection, text, 6)).toEqual({
      line: 3,
      character: 0,
    });
    expect(positionWithinSelection(selection, text, 7)).toEqual({
      line: 4,
      character: 0,
    });
    expect(positionWithinSelection(selection, text, 8)).toEqual({
      line: 4,
      character: 1,
    });
  });

  it("labels the compact acceptance action", () => {
    expect(acceptLensTitle(8, 8)).toBe("$(check) Accept all (8)");
    expect(acceptLensTitle(3, 8)).toBe("$(check) Accept 3 of 8");
    expect(acceptLensTitle(0, 8)).toBe("$(circle-slash) No changes selected");
  });

  it("builds a trusted hover action with optional diff preview", () => {
    const markdown = hunkHoverMarkdown(
      2,
      8,
      true,
      "latexComfort.ai.review.toggleHunk",
      { deleted: "old text", insert: "new text" },
    );

    expect(markdown).toContain("**Change 3 of 8**");
    expect(markdown).toContain("~~old text~~ → **new text**");
    expect(markdown).toContain("Skip this change");
    expect(markdown).toContain("command:latexComfort.ai.review.toggleHunk?%5B2%2Cfalse%5D");
    expect(inlineChangePreview("  hello\n  world  ")).toBe("→ hello world");
  });
});
