import { describe, expect, it } from "vitest";
import { runSubmissionPreflight } from "./checks";

describe("runSubmissionPreflight", () => {
  it("detects arXiv case mismatches, missing assets, and missing .bbl", () => {
    const issues = runSubmissionPreflight({
      texFiles: [
        {
          path: "main.tex",
          content: [
            "\\includegraphics{figures/Arch.png}",
            "\\includegraphics{figures/missing.png}",
            "See \\cite{smith2024}.",
          ].join("\n"),
        },
      ],
      bibKeys: new Set(["smith2024"]),
      projectFiles: ["main.tex", "figures/arch.png"],
      hasBbl: false,
    });

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "arxiv",
          severity: "error",
          file: "main.tex",
          line: 1,
        }),
        expect.objectContaining({
          category: "arxiv",
          severity: "warning",
          file: "main.tex",
          line: 2,
        }),
        expect.objectContaining({
          category: "arxiv",
          severity: "info",
          message: "No .bbl file found in workspace",
        }),
      ]),
    );
  });

  it("flags TODOs, anonymity leaks, dangling refs/cites, and ignores escaped % TODO", () => {
    const issues = runSubmissionPreflight({
      texFiles: [
        {
          path: "main.tex",
          content: [
            "100\\% TODO not a comment",
            "% TODO: add ablation",
            "\\thanks{Funded by Grant 123}",
            "Code at https://github.com/acme/secret-repo.",
            "\\label{sec:unused}",
            "See \\ref{sec:missing} and \\cite{unknown2025}.",
          ].join("\n"),
        },
      ],
      bibKeys: new Set(["unused2020"]),
      projectFiles: ["main.tex"],
      hasBbl: true,
    });

    expect(issues.some((i) => i.line === 1 && i.category === "todos")).toBe(false);
    expect(issues.some((i) => i.line === 2 && i.category === "todos")).toBe(true);
    expect(issues.filter((i) => i.category === "anonymity")).toHaveLength(2);
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ category: "references", severity: "error", line: 6, message: expect.stringContaining("sec:missing") }),
        expect.objectContaining({ category: "references", severity: "error", line: 6, message: expect.stringContaining("unknown2025") }),
        expect.objectContaining({ category: "references", severity: "info", line: 5, message: expect.stringContaining("sec:unused") }),
        expect.objectContaining({ category: "references", severity: "info", message: expect.stringContaining("unused2020") }),
      ]),
    );
  });
});
