import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface ExtensionManifest {
  activationEvents?: string[];
  contributes?: {
    commands?: Array<{ command: string; title: string }>;
    menus?: {
      commandPalette?: Array<{ command: string }>;
    };
  };
}

function readManifest(relativeUrl: string): ExtensionManifest {
  return JSON.parse(
    readFileSync(new URL(relativeUrl, import.meta.url), "utf8"),
  ) as ExtensionManifest;
}

describe("AI extension manifests", () => {
  const manifests = [
    ["latex-comfort-ai", readManifest("../package.json")],
    [
      "latex-comfort-ai-experimental",
      readManifest("../../latex-comfort-ai-experimental/package.json"),
    ],
  ] as const;

  it.each(manifests)(
    "%s activates and exposes every contributed command in the command palette",
    (_name, manifest) => {
      const contributed = (manifest.contributes?.commands ?? []).map(
        (entry) => entry.command,
      );
      const palette = (manifest.contributes?.menus?.commandPalette ?? []).map(
        (entry) => entry.command,
      );
      const activation = manifest.activationEvents ?? [];

      expect(contributed).toContain("latexComfort.ai.agent.configureReview");
      expect(contributed).toContain("latexComfort.ai.configureReviewSurface");
      expect(palette).toEqual(contributed);
      expect(activation).toEqual(contributed.map((id) => `onCommand:${id}`));
    },
  );
});
