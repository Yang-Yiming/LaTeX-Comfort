import { describe, expect, it } from "vitest";
import {
  buildFigureSnippet,
  extensionForMime,
  nextFigureFileName,
  resolveFiguresDirectory,
  slugifyFigureName,
} from "./paste";

describe("figure paste helpers", () => {
  it("maps mime types and fallback filenames to extensions", () => {
    expect(extensionForMime("image/png")).toBe(".png");
    expect(extensionForMime("image/jpeg; charset=utf-8")).toBe(".jpg");
    expect(extensionForMime("image/svg+xml")).toBe(".svg");
    expect(extensionForMime("application/octet-stream", "chart.pdf")).toBe(".pdf");
    expect(extensionForMime("text/plain", "notes.txt")).toBeUndefined();
  });

  it("slugifies names and avoids filename collisions", () => {
    expect(slugifyFigureName("My Architecture Diagram!.png")).toBe("my-architecture-diagram");
    expect(slugifyFigureName("___")).toBe("figure");

    const now = new Date(2026, 11, 13, 15, 10, 5);
    expect(nextFigureFileName(new Set(), "image.png", ".png", now)).toBe(
      "fig-20261213-151005.png",
    );
    expect(
      nextFigureFileName(
        new Set(["arch.png", "arch-2.png"]),
        "Arch.png",
        ".png",
        now,
      ),
    ).toBe("arch-3.png");
  });

  it("builds a VS Code-escaped LaTeX figure snippet with POSIX path and caption/label placeholders", () => {
    const snippet = buildFigureSnippet({
      relativePath: "figures\\arch.png",
      labelSlug: "arch.png",
      width: "0.85\\textwidth",
    });

    expect(snippet).toContain("\\\\begin{figure}[htbp]");
    expect(snippet).toContain("\\\\includegraphics[width=0.85\\\\textwidth]{figures/arch.png}");
    expect(snippet).toContain("\\\\caption{${1:Caption}}");
    expect(snippet).toContain("\\\\label{fig:${2:arch}}");
    expect(snippet).toContain("\\\\end{figure}");
  });

  it("escapes snippet metacharacters in figure relativePath and width", () => {
    const snippet = buildFigureSnippet({
      relativePath: "figures/cost-$1-$TM_FILENAME}v2.png",
      labelSlug: "cost-$1}v2.png",
      width: "0.8\\linewidth\\$2}",
    });

    expect(snippet).toContain(
      "\\\\includegraphics[width=0.8\\\\linewidth\\\\\\$2}]{figures/cost-\\$1-\\$TM_FILENAME}v2.png}",
    );
    expect(snippet).toContain("\\\\label{fig:${2:cost-1-v2}}");

    // Verify VS Code SnippetParser unescapes back to the exact literal path and width.
    const rendered = snippet
      .replace(/\$\{\d+:([^}]*)\}/g, "$1")
      .replace(/\\([\\$}])/g, "$1");
    expect(rendered).toContain(
      "\\includegraphics[width=0.8\\linewidth\\$2}]{figures/cost-$1-$TM_FILENAME}v2.png}",
    );
    expect(rendered).toContain("\\caption{Caption}");
    expect(rendered).toContain("\\label{fig:cost-1-v2}");
  });

  it("validates figures.directory and rejects path traversal and absolute paths", () => {
    expect(resolveFiguresDirectory(undefined)).toBe("figures");
    expect(resolveFiguresDirectory("")).toBe("figures");
    expect(resolveFiguresDirectory("   ")).toBe("figures");
    expect(resolveFiguresDirectory("figures")).toBe("figures");
    expect(resolveFiguresDirectory("assets/figures/")).toBe("assets/figures");
    expect(resolveFiguresDirectory("./assets\\figs/")).toBe("assets/figs");
    expect(resolveFiguresDirectory(".")).toBe(".");
    expect(resolveFiguresDirectory("./")).toBe(".");
    expect(resolveFiguresDirectory("figures/v1..v2")).toBe("figures/v1..v2");

    expect(resolveFiguresDirectory("..")).toBeUndefined();
    expect(resolveFiguresDirectory("../outside")).toBeUndefined();
    expect(resolveFiguresDirectory("..\\outside")).toBeUndefined();
    expect(resolveFiguresDirectory("figures/../../outside")).toBeUndefined();
    expect(resolveFiguresDirectory("figures/../other")).toBeUndefined();
    expect(resolveFiguresDirectory("/etc/figures")).toBeUndefined();
    expect(resolveFiguresDirectory("\\server\\share")).toBeUndefined();
    expect(resolveFiguresDirectory("C:\\Users\\paper\\figures")).toBeUndefined();
    expect(resolveFiguresDirectory("C:/Users/paper/figures")).toBeUndefined();
    expect(resolveFiguresDirectory("figures/\0evil")).toBeUndefined();
  });
});
