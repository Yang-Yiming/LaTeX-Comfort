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

  it("extracts label keys from \\hyperref[label]{text} without flagging display text or marking label unused", () => {
    const issues = runSubmissionPreflight({
      texFiles: [
        {
          path: "main.tex",
          content: [
            "\\section{Intro}\\label{sec:intro}",
            "\\section{Method}\\label{sec:method}",
            "\\begin{equation}x=1\\label{eq:one}\\end{equation}",
            "See \\hyperref[sec:intro]{Section 1} and \\hyperref[sec:method]{the \\ref*{sec:method} method}.",
            "Also check \\eqref{eq:one}, \\cref{sec:intro,sec:method}, and \\autoref{sec:intro}.",
            "External link: \\href{https://example.com}{Example}.",
            "Broken link: \\hyperref[sec:dangling]{Appendix A}.",
          ].join("\n"),
        },
      ],
      projectFiles: ["main.tex"],
      hasBbl: true,
    });

    const refIssues = issues.filter((issue) => issue.category === "references");
    expect(refIssues).toEqual([
      expect.objectContaining({
        category: "references",
        severity: "error",
        file: "main.tex",
        line: 7,
        message: 'Undefined label reference "\\ref{sec:dangling}"',
      }),
    ]);
  });

  it("resolves \\includegraphics using \\graphicspath across project files while ignoring commented declarations", () => {
    const issues = runSubmissionPreflight({
      texFiles: [
        {
          path: "sections/method.tex",
          content: [
            "\\includegraphics{arch}",
            "\\includegraphics{plot}",
            "\\includegraphics{Arch.png}",
            "\\includegraphics{ignored_dir_img}",
          ].join("\n"),
        },
        {
          path: "preamble.tex",
          content: [
            "% \\graphicspath{{commented/}}",
            "\\graphicspath{",
            "  {figures/} % main figures",
            "  % {disabled/}",
            "  {img/}",
            "}",
          ].join("\n"),
        },
      ],
      projectFiles: [
        "preamble.tex",
        "sections/method.tex",
        "figures/arch.png",
        "img/plot.pdf",
        "commented/ignored_dir_img.png",
      ],
      hasBbl: true,
    });

    const arxivIssues = issues.filter((issue) => issue.category === "arxiv");
    expect(arxivIssues).toEqual([
      expect.objectContaining({
        severity: "error",
        file: "sections/method.tex",
        line: 3,
        message: 'Filename case mismatch for "Arch.png" (disk: "figures/arch.png")',
      }),
      expect.objectContaining({
        severity: "warning",
        file: "sections/method.tex",
        line: 4,
        message: 'Missing image asset "ignored_dir_img"',
      }),
    ]);
  });

  it("reports all repository URLs on the same line, draft commands, Acknowledgements, \\input/\\include mismatches, and \\nocite{*}", () => {
    const issues = runSubmissionPreflight({
      texFiles: [
        {
          path: "main.tex",
          content: [
            "Code: \\url{https://github.com/acme/repo-one} and \\href{https://gitlab.com/acme/repo-two}{mirror}.",
            "\\input{sections/Intro}",
            "\\include{sections/missing_sec}",
            "\\todo[inline]{Rewrite intro}",
            "\\textcolor{red}{Draft number}",
            "\\section*{Acknowledgements}",
            "\\nocite{*}",
          ].join("\n"),
        },
      ],
      bibKeys: new Set(["smith2024"]),
      projectFiles: ["main.tex", "sections/intro.tex"],
      hasBbl: false,
    });

    const repoIssues = issues.filter(
      (issue) => issue.category === "anonymity" && issue.line === 1,
    );
    expect(repoIssues).toHaveLength(2);
    expect(repoIssues.map((issue) => issue.message)).toEqual([
      "Potential identifying repository URL: https://github.com/acme/repo-one",
      "Potential identifying repository URL: https://gitlab.com/acme/repo-two",
    ]);

    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "arxiv",
          severity: "error",
          line: 2,
          message: 'Filename case mismatch for "\\input{sections/Intro}" (disk: "sections/intro.tex")',
        }),
        expect.objectContaining({
          category: "arxiv",
          severity: "warning",
          line: 3,
          message: 'Missing included file "sections/missing_sec"',
        }),
        expect.objectContaining({ category: "todos", severity: "warning", line: 4 }),
        expect.objectContaining({ category: "todos", severity: "warning", line: 5 }),
        expect.objectContaining({ category: "anonymity", severity: "warning", line: 6 }),
      ]),
    );

    // \nocite{*} must not trigger an undefined "*" citation error or a missing .bbl notice.
    expect(issues.some((issue) => issue.severity === "error" && issue.category === "references")).toBe(false);
    expect(issues.some((issue) => issue.message === "No .bbl file found in workspace")).toBe(false);
  });
});
