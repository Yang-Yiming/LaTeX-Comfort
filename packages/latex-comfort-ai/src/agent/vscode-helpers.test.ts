import { beforeEach, describe, expect, it, vi } from "vitest";

const vscodeState = vi.hoisted(() => {
  const closeListeners = new Set<(terminal: unknown) => void>();
  return {
    configValues: new Map<string, unknown>(),
    workspaceFolders: undefined as
      | Array<{ uri: { scheme: string; fsPath: string } }>
      | undefined,
    activeTextEditor: undefined as
      | { document: { uri: { scheme: string; fsPath: string } } }
      | undefined,
    createTerminal: vi.fn(),
    closeListeners,
  };
});

vi.mock("vscode", () => ({
  workspace: {
    getConfiguration: vi.fn(() => ({
      get: <T>(key: string, defaultValue: T): T =>
        vscodeState.configValues.has(key)
          ? (vscodeState.configValues.get(key) as T)
          : defaultValue,
    })),
    get workspaceFolders() {
      return vscodeState.workspaceFolders;
    },
  },
  window: {
    get activeTextEditor() {
      return vscodeState.activeTextEditor;
    },
    createTerminal: vscodeState.createTerminal,
    onDidCloseTerminal: vi.fn((listener: (terminal: unknown) => void) => {
      vscodeState.closeListeners.add(listener);
      return {
        dispose: () => {
          vscodeState.closeListeners.delete(listener);
        },
      };
    }),
  },
}));

import {
  activeFileDirectory,
  authenticateInTerminal,
  readAgentApprovalMode,
  readAgentSettings,
  workspaceDirectory,
} from "./vscode-helpers";

describe("vscode-helpers", () => {
  beforeEach(() => {
    vscodeState.configValues.clear();
    vscodeState.workspaceFolders = undefined;
    vscodeState.activeTextEditor = undefined;
    vscodeState.createTerminal.mockReset();
    vscodeState.closeListeners.clear();
  });

  it("reads default and overridden agent settings", () => {
    expect(readAgentSettings()).toEqual({
      opencodePath: "opencode",
      codexAcpPath: "codex-acp",
      codexPath: "codex",
      opencodeModel: "",
      codexModel: "",
    });

    vscodeState.configValues.set("opencode.path", "/usr/local/bin/opencode");
    vscodeState.configValues.set("codex.acpPath", "/opt/codex-acp");
    vscodeState.configValues.set("codex.path", "/opt/codex");
    vscodeState.configValues.set("opencode.model", "anthropic/claude-sonnet");
    vscodeState.configValues.set("codex.model", "openai/gpt-5");

    expect(readAgentSettings()).toEqual({
      opencodePath: "/usr/local/bin/opencode",
      codexAcpPath: "/opt/codex-acp",
      codexPath: "/opt/codex",
      opencodeModel: "anthropic/claude-sonnet",
      codexModel: "openai/gpt-5",
    });

    expect(readAgentApprovalMode()).toBe("approval-required");
    vscodeState.configValues.set("approvalMode", "auto");
    expect(readAgentApprovalMode()).toBe("auto");
    vscodeState.configValues.set("approvalMode", "invalid");
    expect(readAgentApprovalMode()).toBe("approval-required");
  });

  it("returns the first local file workspace directory and active file directory", () => {
    vscodeState.workspaceFolders = [
      { uri: { scheme: "vscode-vfs", fsPath: "/virtual" } },
      { uri: { scheme: "file", fsPath: "/workspace/paper" } },
    ];
    expect(workspaceDirectory()).toBe("/workspace/paper");

    vscodeState.workspaceFolders = [
      { uri: { scheme: "vscode-vfs", fsPath: "/virtual" } },
    ];
    expect(workspaceDirectory()).toBeUndefined();

    vscodeState.activeTextEditor = {
      document: { uri: { scheme: "file", fsPath: "/workspace/paper/main.tex" } },
    };
    expect(activeFileDirectory()).toBe("/workspace/paper");

    vscodeState.activeTextEditor = {
      document: { uri: { scheme: "untitled", fsPath: "Untitled-1" } },
    };
    expect(activeFileDirectory()).toBeUndefined();
  });

  it("runs terminal authentication using agent definitions and waits for terminal close", async () => {
    const show = vi.fn();
    const createdTerminal = { show };
    vscodeState.createTerminal.mockReturnValue(createdTerminal);

    const pending = authenticateInTerminal(
      "codex",
      {
        id: "login",
        label: "Sign in",
        type: "terminal",
        args: ["login"],
        env: { EXTRA_AUTH: "1" },
      },
      {
        opencodePath: "opencode",
        codexAcpPath: "/custom/codex-acp",
        codexPath: "/custom/codex",
      },
    );

    expect(vscodeState.createTerminal).toHaveBeenCalledWith({
      name: "Codex Login",
      shellPath: "/custom/codex-acp",
      shellArgs: ["login"],
      env: expect.objectContaining({
        CODEX_PATH: "/custom/codex",
        EXTRA_AUTH: "1",
      }),
    });
    expect(show).toHaveBeenCalledTimes(1);

    // Closing an unrelated terminal should not resolve the auth wait.
    for (const listener of vscodeState.closeListeners) {
      listener({ show: vi.fn() });
    }
    expect(vscodeState.closeListeners.size).toBe(1);

    for (const listener of vscodeState.closeListeners) {
      listener(createdTerminal);
    }
    await pending;
    expect(vscodeState.closeListeners.size).toBe(0);
  });

  it("includes opencode default args when authenticating opencode in terminal", async () => {
    const show = vi.fn();
    const createdTerminal = { show };
    vscodeState.createTerminal.mockReturnValue(createdTerminal);
    vscodeState.configValues.set("opencode.path", "/custom/opencode");

    const pending = authenticateInTerminal("opencode", {
      id: "login",
      label: "Login",
      type: "terminal",
      args: ["--auth"],
    });

    expect(vscodeState.createTerminal).toHaveBeenCalledWith({
      name: "OpenCode Login",
      shellPath: "/custom/opencode",
      shellArgs: ["acp", "--auth"],
      env: expect.any(Object),
    });

    for (const listener of vscodeState.closeListeners) {
      listener(createdTerminal);
    }
    await pending;
  });
});
