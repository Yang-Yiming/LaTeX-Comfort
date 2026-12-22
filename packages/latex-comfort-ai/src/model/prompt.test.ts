import { describe, expect, it } from "vitest";
import { buildEditPrompt, cleanModelReply, preserveEdgeWhitespace } from "./prompt";

describe("buildEditPrompt", () => {
  it("asks for a complete replacement with no diff or commentary", () => {
    const prompt = buildEditPrompt({
      mode: "proofread",
      instruction: "Fix grammar only.",
      text: "This are wrong.",
      path: "paper.tex",
      languageId: "latex",
    });

    expect(prompt.system).toContain("complete replacement");
    expect(prompt.system).toContain("not a diff");
    expect(prompt.user).toContain("paper.tex");
    expect(prompt.user).toContain("This are wrong.");
    expect(prompt.user).toContain("Fix grammar only.");
  });

  it("includes bounded surrounding context for LaTeX", () => {
    const prompt = buildEditPrompt({
      mode: "polish",
      instruction: "Make it clearer.",
      text: "selected",
      path: "paper.tex",
      languageId: "latex",
      contextBefore: "before",
      contextAfter: "after",
    });

    expect(prompt.user).toContain("read-only reference");
    expect(prompt.user).toContain("before");
    expect(prompt.user).toContain("after");
    expect(prompt.user).toContain("Selected text");
  });

  it("omits surrounding context sections when empty or whitespace-only", () => {
    const prompt = buildEditPrompt({
      mode: "proofread",
      instruction: "",
      text: "Hello world.",
      path: "paper.tex",
      languageId: "latex",
      contextBefore: "   \n\t  ",
      contextAfter: "",
    });

    expect(prompt.user).not.toContain("Context before");
    expect(prompt.user).not.toContain("Context after");
  });

  it("omits custom macro reference when customMacros is absent or empty", () => {
    const withoutMacros = buildEditPrompt({
      mode: "proofread",
      instruction: "",
      text: "Hello world.",
      path: "paper.tex",
      languageId: "latex",
    });
    const emptyMacros = buildEditPrompt({
      mode: "proofread",
      instruction: "",
      text: "Hello world.",
      path: "paper.tex",
      languageId: "latex",
      customMacros: [],
    });

    expect(withoutMacros.user).not.toContain("custom LaTeX macros");
    expect(emptyMacros.user).not.toContain("custom LaTeX macros");
  });

  it("includes deduplicated custom macros bounded to 100 entries", () => {
    const manyMacros = Array.from({ length: 120 }, (_, i) => `\\macro${i}`);
    const prompt = buildEditPrompt({
      mode: "polish",
      instruction: "Polish prose.",
      text: "Let x \\in \\macro0.",
      path: "paper.tex",
      languageId: "latex",
      customMacros: ["\\macro0", ...manyMacros, "  "],
    });

    expect(prompt.user).toContain("Document custom LaTeX macros (preserve exact spelling):");
    expect(prompt.user).toContain("\\macro0");
    expect(prompt.user).toContain("\\macro99");
    expect(prompt.user).not.toContain("\\macro100");
  });
});

describe("cleanModelReply", () => {
  it("strips fenced code and reasoning blocks", () => {
    expect(
      cleanModelReply("```latex\n\\textbf{Hello}\n```"),
    ).toBe("\\textbf{Hello}");
    expect(cleanModelReply("<think>hidden</think>A better sentence.")).toBe(
      "A better sentence.",
    );
  });

  it("keeps unfenced replacement text", () => {
    expect(cleanModelReply("  Better sentence.  ")).toBe("Better sentence.");
  });

  it("preserves original leading indentation and trailing newlines", () => {
    expect(preserveEdgeWhitespace("  Old sentence.\n", "New sentence.")).toBe(
      "  New sentence.\n",
    );
  });
});
