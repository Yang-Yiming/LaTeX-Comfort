import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  let registeredProvider:
    | { provideTextDocumentContent(uri: { toString(): string }): string }
    | undefined;
  let closeListener:
    | ((document: { uri: { scheme: string; toString(): string } }) => void)
    | undefined;

  const registrationDispose = vi.fn();
  const closeDispose = vi.fn();
  const executeCommand = vi.fn(async () => undefined);
  const emitterDisposes: Array<ReturnType<typeof vi.fn>> = [];

  class MockEventEmitter<T> {
    readonly event = vi.fn();
    readonly fire = vi.fn((_value: T) => undefined);
    readonly dispose = vi.fn();

    constructor() {
      emitterDisposes.push(this.dispose);
    }
  }

  return {
    get registeredProvider() {
      return registeredProvider;
    },
    get closeListener() {
      return closeListener;
    },
    registrationDispose,
    closeDispose,
    executeCommand,
    emitterDisposes,
    reset() {
      registeredProvider = undefined;
      closeListener = undefined;
      registrationDispose.mockClear();
      closeDispose.mockClear();
      executeCommand.mockClear();
      emitterDisposes.length = 0;
    },
    vscodeMock: {
      EventEmitter: MockEventEmitter,
      ViewColumn: { One: 1 },
      Uri: {
        from(parts: { scheme: string; path: string }) {
          return {
            scheme: parts.scheme,
            path: parts.path,
            toString: () => `${parts.scheme}:${parts.path}`,
          };
        },
      },
      workspace: {
        registerTextDocumentContentProvider: vi.fn(
          (
            _scheme: string,
            provider: {
              provideTextDocumentContent(uri: { toString(): string }): string;
            },
          ) => {
            registeredProvider = provider;
            return { dispose: registrationDispose };
          },
        ),
        onDidCloseTextDocument: vi.fn(
          (
            listener: (document: {
              uri: { scheme: string; toString(): string };
            }) => void,
          ) => {
            closeListener = listener;
            return { dispose: closeDispose };
          },
        ),
      },
      commands: {
        executeCommand,
      },
    },
  };
});

vi.mock("vscode", () => state.vscodeMock);

import * as vscode from "vscode";
import { AgentProposalDiff, ProposalContentProvider } from "./proposal-diff";

describe("ProposalContentProvider and AgentProposalDiff", () => {
  beforeEach(() => {
    state.reset();
  });

  it("clears stored virtual documents when disposed", () => {
    const provider = new ProposalContentProvider();
    const uri = vscode.Uri.from({
      scheme: "latex-comfort-agent-proposal",
      path: "/1/before/main.tex",
    });

    provider.set(uri, "original content");
    expect(provider.provideTextDocumentContent(uri)).toBe("original content");

    provider.dispose();

    expect(provider.provideTextDocumentContent(uri)).toBe("");
    expect(state.emitterDisposes[0]).toHaveBeenCalledOnce();
  });

  it("evicts oldest cached documents once capacity is exceeded", () => {
    const provider = new ProposalContentProvider(2);
    const first = vscode.Uri.from({
      scheme: "latex-comfort-agent-proposal",
      path: "/1/before/a.tex",
    });
    const second = vscode.Uri.from({
      scheme: "latex-comfort-agent-proposal",
      path: "/1/after/a.tex",
    });
    const third = vscode.Uri.from({
      scheme: "latex-comfort-agent-proposal",
      path: "/2/before/b.tex",
    });

    provider.set(first, "one");
    provider.set(second, "two");
    provider.set(third, "three");

    expect(provider.provideTextDocumentContent(first)).toBe("");
    expect(provider.provideTextDocumentContent(second)).toBe("two");
    expect(provider.provideTextDocumentContent(third)).toBe("three");

    provider.dispose();
  });

  it("cleans up closed proposal documents and clears all entries on dispose", async () => {
    const diffViewer = new AgentProposalDiff();
    await diffViewer.open({
      path: "/work/main.tex",
      oldText: "old\n",
      newText: "new\n",
    });

    const provider = state.registeredProvider;
    expect(provider).toBeDefined();
    const [, beforeUri, afterUri] = state.executeCommand.mock.calls[0] as unknown as [
      string,
      vscode.Uri,
      vscode.Uri,
    ];
    expect(provider!.provideTextDocumentContent(beforeUri)).toBe("old\n");
    expect(provider!.provideTextDocumentContent(afterUri)).toBe("new\n");

    // Closing an unrelated document leaves proposal content intact.
    state.closeListener?.({
      uri: { scheme: "file", toString: () => "file:///work/main.tex" },
    });
    expect(provider!.provideTextDocumentContent(beforeUri)).toBe("old\n");

    // Closing the proposal document removes its cached content.
    state.closeListener?.({ uri: beforeUri });
    expect(provider!.provideTextDocumentContent(beforeUri)).toBe("");
    expect(provider!.provideTextDocumentContent(afterUri)).toBe("new\n");

    diffViewer.dispose();
    expect(provider!.provideTextDocumentContent(afterUri)).toBe("");
    expect(state.closeDispose).toHaveBeenCalledOnce();
    expect(state.registrationDispose).toHaveBeenCalledOnce();
  });
});
