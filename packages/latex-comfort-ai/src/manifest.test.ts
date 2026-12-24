import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

interface ConfigurationSection {
  title: string;
  properties: Record<string, unknown>;
}

interface ExtensionManifest {
  activationEvents?: string[];
  contributes?: {
    commands?: Array<{ command: string; title: string }>;
    menus?: {
      commandPalette?: Array<{ command: string }>;
    };
    configuration?: ConfigurationSection[];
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

      expect(contributed).toEqual([
        "latexComfort.ai.openAgent",
        "latexComfort.ai.editSelection",
        "latexComfort.ai.configure",
      ]);
      expect(palette).toEqual(contributed);
      expect(activation).toEqual(contributed.map((id) => `onCommand:${id}`));
    },
  );

  it.each(manifests)(
    "%s organizes AI settings into Selection Edit, Providers, and Agent sections",
    (_name, manifest) => {
      const sections = manifest.contributes?.configuration ?? [];
      expect(sections.map((section) => section.title)).toEqual([
        "LaTeX Comfort AI: Selection Edit",
        "LaTeX Comfort AI: Providers",
        "LaTeX Comfort AI: Agent",
      ]);
      expect(Object.keys(sections[0]?.properties ?? {})).toContain(
        "latexComfort.ai.edit.provider",
      );
      expect(Object.keys(sections[1]?.properties ?? {})).toContain(
        "latexComfort.ai.providers.deepseek.model",
      );
      expect(Object.keys(sections[2]?.properties ?? {})).toContain(
        "latexComfort.ai.agent.opencode.path",
      );
    },
  );
});
