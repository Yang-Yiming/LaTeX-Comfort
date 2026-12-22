import { afterEach, describe, expect, it, vi } from "vitest";

const {
  registeredCommands,
  diagnosticsListeners,
  getDiagnosticsMock,
  showInformationMessageMock,
  showQuickPickMock,
  statusBarItem,
} = vi.hoisted(() => ({
  registeredCommands: new Map<string, (...args: unknown[]) => unknown>(),
  diagnosticsListeners: [] as Array<() => void>,
  getDiagnosticsMock: vi.fn<() => Array<[unknown, unknown[]]>>(() => []),
  showInformationMessageMock: vi.fn(),
  showQuickPickMock: vi.fn(async () => undefined),
  statusBarItem: {
    command: undefined as string | undefined,
    name: undefined as string | undefined,
    text: "",
    tooltip: "",
    backgroundColor: undefined as unknown,
    show: vi.fn(),
    hide: vi.fn(),
    dispose: vi.fn(),
  },
}));

vi.mock("vscode", () => ({
  StatusBarAlignment: { Left: 1 },
  QuickPickItemKind: { Separator: -1 },
  ThemeColor: class ThemeColor {
    constructor(public readonly id: string) {}
  },
  ThemeIcon: class ThemeIcon {
    constructor(public readonly id: string, public readonly color?: unknown) {}
  },
  window: {
    activeTextEditor: undefined,
    createStatusBarItem: () => statusBarItem,
    onDidChangeActiveTextEditor: () => ({ dispose: vi.fn() }),
    showInformationMessage: showInformationMessageMock,
    showQuickPick: showQuickPickMock,
    showTextDocument: vi.fn(),
    showErrorMessage: vi.fn(),
  },
  workspace: {
    getWorkspaceFolder: () => undefined,
    asRelativePath: (uri: { path?: string; toString: () => string }) => uri.path ?? uri.toString(),
    openTextDocument: vi.fn(),
  },
  languages: {
    getDiagnostics: getDiagnosticsMock,
    onDidChangeDiagnostics: (listener: () => void) => {
      diagnosticsListeners.push(listener);
      return { dispose: vi.fn() };
    },
  },
  commands: {
    registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
      registeredCommands.set(id, handler);
      return { dispose: vi.fn() };
    },
  },
  Uri: {
    parse: (value: string) => ({ toString: () => value, path: value }),
  },
  Range: class Range {
    constructor(
      public readonly startLine: number,
      public readonly startChar: number,
      public readonly endLine: number,
      public readonly endChar: number,
    ) {}
  },
  Selection: class Selection {
    constructor(public readonly anchor: unknown, public readonly active: unknown) {}
  },
  TextEditorRevealType: { InCenterIfOutsideViewport: 2 },
}));

import { CompileProblemsController, SHOW_COMPILE_PROBLEMS_COMMAND } from "./controller";

describe("CompileProblemsController", () => {
  afterEach(() => {
    vi.useRealTimers();
    registeredCommands.clear();
    diagnosticsListeners.length = 0;
    getDiagnosticsMock.mockReset().mockReturnValue([]);
    showInformationMessageMock.mockReset();
    showQuickPickMock.mockReset().mockResolvedValue(undefined);
    statusBarItem.show.mockReset();
    statusBarItem.hide.mockReset();
    statusBarItem.dispose.mockReset();
  });

  it("flushes pending debounced diagnostic updates immediately when show() is invoked", async () => {
    vi.useFakeTimers();

    const controller = new CompileProblemsController();
    const disposables = controller.start();

    expect(getDiagnosticsMock).toHaveBeenCalledTimes(1);

    // Diagnostics arrive and schedule a 100ms debounced refresh.
    getDiagnosticsMock.mockReturnValue([
      [
        { path: "main.tex", toString: () => "file:///workspace/main.tex" },
        [
          {
            range: {
              start: { line: 9, character: 0 },
              end: { line: 9, character: 12 },
            },
            severity: 0,
            message: "Undefined control sequence",
            source: "LaTeX",
          },
        ],
      ],
    ]);
    for (const listener of diagnosticsListeners) listener();

    // Invoke Show Compile Problems before the 100ms debounce timer fires.
    const showHandler = registeredCommands.get(SHOW_COMPILE_PROBLEMS_COMMAND);
    expect(showHandler).toBeDefined();
    showHandler!();
    await Promise.resolve();

    expect(showInformationMessageMock).not.toHaveBeenCalled();
    expect(showQuickPickMock).toHaveBeenCalledTimes(1);
    const items = (showQuickPickMock.mock.calls[0] as unknown[] | undefined)?.[0] as Array<{ label: string }>;
    expect(items.some((item) => item.label.includes("Undefined control sequence"))).toBe(true);

    // Advancing timers past 100ms should not trigger a redundant refresh.
    const callsAfterShow = getDiagnosticsMock.mock.calls.length;
    vi.advanceTimersByTime(200);
    expect(getDiagnosticsMock).toHaveBeenCalledTimes(callsAfterShow);

    for (const d of disposables) d.dispose();
  });
});
