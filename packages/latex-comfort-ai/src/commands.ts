import * as path from "node:path";
import * as vscode from "vscode";
import {
  COMMANDS,
  type EditMode,
  type SelectionContext,
} from "@latex-comfort/shared";
import { runAgentCommand } from "./agent/command";
import { agentDefinitions } from "./agent/definitions";
import { runAcpAgent } from "./agent/runner";
import type {
  AgentAuthDecision,
  AgentAuthRequest,
  AgentId,
  AgentModelSelection,
  AgentSettings,
} from "./agent/types";
import { getCoreApi } from "./core-api";
import {
  extractCustomMacrosFromSources,
  hasDocumentClass,
  isLatexLanguageId,
} from "./diff/latex-guard";
import {
  readEditContextSettings,
  readProviderSettings,
  readReviewPresentation,
} from "./model/vscode-settings";
import { reviewPresentationOptions } from "./review/presentation-options";
import type { ReviewPresentationSetting } from "./review/presentation";
import type { EditController } from "./session/controller";

type ModePick = vscode.QuickPickItem & {
  mode: EditMode;
  presetInstruction?: string;
  needsInput?: boolean;
};

const MODE_ITEMS: ModePick[] = [
  {
    label: "Proofread",
    description: "Correct spelling, grammar and punctuation only",
    mode: "proofread",
  },
  {
    label: "Polish",
    description: "Improve clarity, flow and academic style",
    mode: "polish",
  },
  {
    label: "Tighten",
    description: "Trim filler and redundancy while keeping technical meaning",
    mode: "polish",
    presetInstruction: "Tighten the prose, remove filler and redundancy, and keep the technical meaning and all LaTeX intact.",
  },
  {
    label: "Academic English",
    description: "Rewrite or translate into clear, formal academic English",
    mode: "rewrite",
    presetInstruction: "Translate or rewrite into clear, formal academic English while preserving all technical terms and LaTeX markup.",
  },
  {
    label: "Rewrite…",
    description: "Give the AI your own instruction",
    mode: "rewrite",
    needsInput: true,
  },
];

export async function editSelection(controller: EditController): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage(
      "Open a file before using LaTeX Comfort AI.",
    );
    return;
  }
  if (editor.selection.isEmpty) {
    void vscode.window.showInformationMessage(
      "Select the text you want LaTeX Comfort AI to edit.",
    );
    return;
  }
  if (editor.document.isClosed || editor.document.uri.scheme === "untitled") {
    void vscode.window.showInformationMessage(
      "Save the file before asking LaTeX Comfort AI to edit it.",
    );
    return;
  }

  const settings = readProviderSettings();
  const selectedText = editor.document.getText(editor.selection);
  if (!selectedText.trim()) {
    void vscode.window.showInformationMessage(
      "The selected text is empty.",
    );
    return;
  }
  if (selectedText.length > settings.maxChars) {
    void vscode.window.showWarningMessage(
      `Select at most ${settings.maxChars.toLocaleString()} characters for one AI edit.`,
    );
    return;
  }

  const pick = await vscode.window.showQuickPick(MODE_ITEMS, {
    title: "LaTeX Comfort AI",
    placeHolder: "What should happen to the selection?",
    ignoreFocusOut: true,
  });
  if (!pick) return;

  let instruction = pick.presetInstruction ?? "";
  if (pick.needsInput) {
    const input = await vscode.window.showInputBox({
      title: "LaTeX Comfort AI: Rewrite",
      prompt: "Describe the change",
      placeHolder: "e.g. tighten this paragraph, preserve citations",
      ignoreFocusOut: true,
      validateInput: (value) =>
        value.trim() ? undefined : "An instruction is required.",
    });
    if (input === undefined) return;
    instruction = input.trim();
  }

  let selection: SelectionContext;
  try {
    const api = await getCoreApi();
    selection = api.getSelectionContext(editor);
  } catch (error) {
    void vscode.window.showErrorMessage(messageOf(error));
    return;
  }

  const editContext = readEditContextSettings();
  const surrounding = contextAround(editor, editContext.contextLines);
  const customMacros = editContext.protectCustomMacros
    ? collectCustomMacros(editor.document)
    : undefined;

  await controller.start(selection, pick.mode, instruction, {
    ...surrounding,
    ...(customMacros?.length ? { customMacros } : {}),
  });
}

function contextAround(
  editor: vscode.TextEditor,
  contextLines: number,
): {
  before: string;
  after: string;
} {
  if (contextLines <= 0) {
    return { before: "", after: "" };
  }
  const { document, selection } = editor;
  const beforeLine = Math.max(0, selection.start.line - contextLines);
  const afterLine = Math.min(
    document.lineCount - 1,
    selection.end.line + contextLines,
  );
  const maxCharsPerSide = Math.min(
    16_000,
    Math.max(4_000, contextLines * 200),
  );
  const before = document
    .getText(
      new vscode.Range(
        new vscode.Position(beforeLine, 0),
        selection.start,
      ),
    )
    .slice(-maxCharsPerSide);
  const after = document
    .getText(
      new vscode.Range(
        selection.end,
        document.lineAt(afterLine).range.end,
      ),
    )
    .slice(0, maxCharsPerSide);
  return { before, after };
}

function isMacroSourceDocument(document: vscode.TextDocument): boolean {
  return (
    isLatexLanguageId(document.languageId) ||
    /\.(?:tex|sty)$/i.test(document.uri.path)
  );
}

function sameWorkspaceScope(
  active: vscode.TextDocument,
  candidate: vscode.TextDocument,
): boolean {
  if (candidate.uri.scheme !== active.uri.scheme) {
    return false;
  }
  const activeFolder = vscode.workspace.getWorkspaceFolder(active.uri);
  if (activeFolder) {
    const candidateFolder = vscode.workspace.getWorkspaceFolder(candidate.uri);
    return candidateFolder?.uri.toString() === activeFolder.uri.toString();
  }
  if (active.uri.scheme === "file") {
    return path.dirname(candidate.uri.fsPath) === path.dirname(active.uri.fsPath);
  }
  return false;
}

function collectCustomMacros(document: vscode.TextDocument): string[] {
  if (!isLatexLanguageId(document.languageId)) {
    return [];
  }
  const activeText = document.getText();
  const sources = [activeText];

  if (!hasDocumentClass(activeText)) {
    const activeUri = document.uri.toString();
    for (const candidate of vscode.workspace.textDocuments) {
      if (candidate.isClosed || candidate.uri.toString() === activeUri) {
        continue;
      }
      if (!isMacroSourceDocument(candidate)) {
        continue;
      }
      if (!sameWorkspaceScope(document, candidate)) {
        continue;
      }
      sources.push(candidate.getText());
    }
  }

  return extractCustomMacrosFromSources(sources);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function configureReviewSurface(
  supportsEditorInset: boolean,
): Promise<void> {
  const current = readReviewPresentation();
  const options = reviewPresentationOptions(supportsEditorInset);
  const currentOption = options.find((option) => option.value === current);
  const picked = await vscode.window.showQuickPick(
    options.map((option) => ({
      label: option.label,
      description: option.description,
      detail: option.detail,
      value: option.value,
      picked: option.value === current,
    })),
    {
      title: "LaTeX Comfort AI: Review Surface",
      placeHolder: `Current: ${currentOption?.label ?? current}`,
      ignoreFocusOut: true,
    },
  );
  if (!picked) return;
  const config = vscode.workspace.getConfiguration("latexComfort.ai");
  await config.update(
    "review.presentation",
    picked.value satisfies ReviewPresentationSetting,
    vscode.ConfigurationTarget.Global,
  );
}

function readAgentSettings(): AgentSettings {
  const config = vscode.workspace.getConfiguration("latexComfort.ai.agent");
  return {
    opencodePath: config.get("opencodePath", "opencode"),
    codexAcpPath: config.get("codexAcpPath", "codex-acp"),
    codexPath: config.get("codexPath", "codex"),
    opencodeModel: config.get("opencodeModel", ""),
    codexModel: config.get("codexModel", ""),
  };
}

function workspaceDirectory(): string | undefined {
  return vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === "file")?.uri.fsPath;
}

function activeFileDirectory(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === "file" ? path.dirname(uri.fsPath) : undefined;
}

async function selectAgentModel(
  agentId: AgentId,
  selection: AgentModelSelection,
  settings: AgentSettings,
): Promise<string | undefined> {
  const preferred = (
    agentId === "opencode" ? settings.opencodeModel : settings.codexModel
  )?.trim();
  if (preferred) {
    if (!selection.options.some((option) => option.value === preferred)) {
      throw new Error(
        `The configured model "${preferred}" is not offered by ${agentId}. ` +
          `Clear latexComfort.ai.agent.${agentId}Model or choose an offered model.`,
      );
    }
    return preferred;
  }
  if (selection.options.length === 1) return selection.options[0]?.value;

  const picked = await vscode.window.showQuickPick(
    selection.options.map((option) => ({
      label: option.label,
      description:
        option.value === selection.current ? "Current default" : option.value,
      detail: option.value === selection.current ? option.value : undefined,
      value: option.value,
    })),
    {
      title: `LaTeX Comfort AI: ${agentId === "opencode" ? "OpenCode" : "Codex"} Model`,
      placeHolder: selection.current
        ? `Current default: ${selection.current}`
        : "Choose the model for this agent run",
      matchOnDescription: true,
      ignoreFocusOut: true,
    },
  );
  return picked?.value;
}

async function authenticateAgent(
  request: AgentAuthRequest,
  settings: AgentSettings,
): Promise<AgentAuthDecision> {
  const methods =
    request.methods.length === 1
      ? request.methods
      : await vscode.window.showQuickPick(
          request.methods.map((method) => ({
            label: method.label,
            description: method.description,
            method,
          })),
          {
            title: "LaTeX Comfort AI: Agent Authentication",
            placeHolder: "Choose how to sign in",
            ignoreFocusOut: true,
          },
        ).then((picked) => (picked ? [picked.method] : []));
  const method = methods[0];
  if (!method) return { type: "cancelled" };

  if (method.type === "terminal") {
    const definition = agentDefinitions(settings).find(
      (candidate) => candidate.id === request.agentId,
    );
    if (!definition) return { type: "cancelled" };
    const terminal = vscode.window.createTerminal({
      name: `${definition.label} Login`,
      shellPath: definition.command,
      shellArgs: [...definition.args, ...(method.args ?? [])],
      env: { ...process.env, ...definition.env, ...method.env },
    });
    const closed = new Promise<void>((resolve) => {
      const subscription = vscode.window.onDidCloseTerminal((candidate) => {
        if (candidate !== terminal) return;
        subscription.dispose();
        resolve();
      });
    });
    terminal.show();
    await closed;
    return { type: "completed" };
  }

  return { type: "agent", methodId: method.id };
}

async function runAgentFromCommand(output: vscode.OutputChannel): Promise<void> {
  const settings = readAgentSettings();
  await runAgentCommand({
    settings,
    output,
    workspaceDirectory,
    activeFileDirectory,
    runAgent: runAcpAgent,
    selectAgent: async () => {
      const picked = await vscode.window.showQuickPick(
        agentDefinitions(settings).map((definition) => ({
          label: definition.label,
          description: definition.command,
          id: definition.id,
        })),
        {
          title: "LaTeX Comfort AI: Run Agent",
          placeHolder: "Choose a local CLI agent",
          ignoreFocusOut: true,
        },
      );
      return picked?.id satisfies AgentId | undefined;
    },
    inputPrompt: async () =>
      vscode.window.showInputBox({
        title: "LaTeX Comfort AI: Run Agent",
        prompt: "What should the agent do in this project?",
        placeHolder: "e.g. inspect the paper and fix compile errors",
        ignoreFocusOut: true,
        validateInput: (value) =>
          value.trim() ? undefined : "Enter a task for the agent.",
      }),
    selectModel: (agentId, selection) =>
      selectAgentModel(agentId, selection, settings),
    authenticate: (request) => authenticateAgent(request, settings),
    requestPermission: async (request) => {
      const items = request.options.map((option) => ({
        title: option.label,
        id: option.id,
      }));
      const picked = await vscode.window.showWarningMessage(
        request.title,
        { modal: true },
        ...items,
      );
      return picked?.id;
    },
    withCancellation: async (task) =>
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: "LaTeX Comfort Agent",
          cancellable: true,
        },
        async (_progress, token) => {
          const abort = new AbortController();
          const subscription = token.onCancellationRequested(() => abort.abort());
          try {
            await task(abort.signal);
          } finally {
            subscription.dispose();
          }
        },
      ),
  });
}

export function registerCommands(
  context: vscode.ExtensionContext,
  controller: EditController,
  options: { supportsEditorInset: boolean } = { supportsEditorInset: false },
): vscode.Disposable[] {
  const agentOutput = vscode.window.createOutputChannel("LaTeX Comfort Agent");
  return [
    vscode.commands.registerCommand(COMMANDS.editSelection, () =>
      editSelection(controller).catch((error: unknown) => {
        void vscode.window.showErrorMessage(messageOf(error));
      }),
    ),
    vscode.commands.registerCommand(COMMANDS.configureProvider, () =>
      import("./model/vscode-settings").then(({ configureProvider }) =>
        configureProvider(context),
      ),
    ),
    vscode.commands.registerCommand(COMMANDS.configureReviewSurface, () =>
      configureReviewSurface(options.supportsEditorInset).catch(
        (error: unknown) => {
          void vscode.window.showErrorMessage(messageOf(error));
        },
      ),
    ),
    vscode.commands.registerCommand(COMMANDS.runAgent, () =>
      runAgentFromCommand(agentOutput).catch((error: unknown) => {
        void vscode.window.showErrorMessage(messageOf(error));
      }),
    ),
    agentOutput,
  ];
}
