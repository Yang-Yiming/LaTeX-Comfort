import { describe, expect, it } from "vitest";
import {
  buildFigureSnippet,
  extensionForMime,
  nextFigureFileName,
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

  it("builds a LaTeX figure snippet with POSIX path and caption/label placeholders", () => {
    const snippet = buildFigureSnippet({
      relativePath: "figures\\arch.png",
      labelSlug: "arch.png",
      width: "0.85\\textwidth",
    });

    expect(snippet).toContain("\\includegraphics[width=0.85\\textwidth]{figures/arch.png}");
    expect(snippet).toContain("\\caption{${1:Caption}}");
    expect(snippet).toContain("\\label{fig:${2:arch}}");
  });
});
