import { beforeEach, describe, expect, it, vi } from "vitest";

const configStore = vi.hoisted(() => new Map<string, Map<string, unknown>>());

vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: vi.fn((section: string) => ({
      get: <T>(key: string, defaultValue: T): T => {
        const bucket = configStore.get(section);
        return bucket?.has(key) ? (bucket.get(key) as T) : defaultValue;
      },
    })),
  },
}));

import {
  readEditContextSettings,
  readProviderSettings,
  readReviewPresentation,
} from "./vscode-settings";

function setSetting(section: string, key: string, value: unknown): void {
  let bucket = configStore.get(section);
  if (!bucket) {
    bucket = new Map();
    configStore.set(section, bucket);
  }
  bucket.set(key, value);
}

describe("vscode-settings", () => {
  beforeEach(() => {
    configStore.clear();
  });

  it("keeps provider models isolated when switching active edit provider", () => {
    setSetting("latexComfort.ai.providers", "deepseek.model", "deepseek-chat");
    setSetting(
      "latexComfort.ai.providers",
      "openaiCompatible.baseUrl",
      "http://localhost:11434/v1",
    );
    setSetting(
      "latexComfort.ai.providers",
      "openaiCompatible.model",
      "qwen2.5-coder",
    );

    setSetting("latexComfort.ai.edit", "provider", "deepseek");
    expect(readProviderSettings()).toMatchObject({
      provider: "deepseek",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-chat",
    });

    setSetting("latexComfort.ai.edit", "provider", "opencode-go");
    expect(readProviderSettings()).toMatchObject({
      provider: "opencode-go",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "deepseek-v4.1-flash",
    });

    setSetting("latexComfort.ai.edit", "provider", "openai-compatible");
    expect(readProviderSettings()).toMatchObject({
      provider: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      model: "qwen2.5-coder",
    });
  });

  it("reads edit reviewSurface and edit context settings from latexComfort.ai.edit", () => {
    setSetting("latexComfort.ai.edit", "reviewSurface", "sidePanel");
    setSetting("latexComfort.ai.edit", "contextLines", 35);
    setSetting("latexComfort.ai.edit", "protectCustomMacros", false);

    expect(readReviewPresentation()).toBe("sidePanel");
    expect(readEditContextSettings()).toEqual({
      contextLines: 35,
      protectCustomMacros: false,
    });
  });
});
