import * as path from "node:path";
import * as vscode from "vscode";
import {
  COMMANDS,
  type EditMode,
  type SelectionContext,
} from "@latex-comfort/shared";
import { getCoreApi } from "./core-api";
import { configureOpenCodeReview } from "./agent/opencode-review";
import { readAgentApprovalMode } from "./agent/vscode-helpers";
import type { AgentApprovalMode } from "./agent/types";
import {
  extractCustomMacrosFromSources,
  hasDocumentClass,
  isLatexLanguageId,
} from "./diff/latex-guard";
import { getProviderPreset } from "./model/presets";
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
  const config = vscode.workspace.getConfiguration("latexComfort.ai.edit");
  await config.update(
    "reviewSurface",
    picked.value satisfies ReviewPresentationSetting,
    vscode.ConfigurationTarget.Global,
  );
}

const APPROVAL_MODE_OPTIONS: ReadonlyArray<{
  value: AgentApprovalMode;
  label: string;
  description: string;
}> = [
  {
    value: "approval-required",
    label: "Ask before edits and commands",
    description: "Recommended for LaTeX writing · shows diff before writing",
  },
  {
    value: "auto",
    label: "Ask for risky actions",
    description: "Auto-approve routine workspace edits; ask before commands or deletes",
  },
  {
    value: "full-access",
    label: "Never ask",
    description: "Apply edits and commands without permission prompts",
  },
];

async function configureAgentApprovalMode(): Promise<void> {
  const current = readAgentApprovalMode();
  const currentOption = APPROVAL_MODE_OPTIONS.find((item) => item.value === current);
  const picked = await vscode.window.showQuickPick(
    APPROVAL_MODE_OPTIONS.map((item) => ({
      label: item.label,
      description: item.description,
      value: item.value,
      picked: item.value === current,
    })),
    {
      title: "LaTeX Comfort AI: Agent Approval Mode",
      placeHolder: `Current: ${currentOption?.label ?? current}`,
      ignoreFocusOut: true,
    },
  );
  if (!picked) return;
  await vscode.workspace
    .getConfiguration("latexComfort.ai.agent")
    .update("approvalMode", picked.value, vscode.ConfigurationTarget.Global);
}

export async function configureAi(
  context: vscode.ExtensionContext,
  supportsEditorInset: boolean,
): Promise<void> {
  const providerSettings = readProviderSettings();
  const preset = getProviderPreset(providerSettings.provider);
  const providerLabel = preset?.label ?? "VS Code Language Model";
  const providerDetail = providerSettings.model
    ? `${providerLabel} · ${providerSettings.model}`
    : providerLabel;
  const reviewSurface = readReviewPresentation();
  const approvalMode = readAgentApprovalMode();
  const approvalLabel =
    APPROVAL_MODE_OPTIONS.find((item) => item.value === approvalMode)?.label ??
    approvalMode;

  const picked = await vscode.window.showQuickPick(
    [
      {
        label: "Selection Edit Provider",
        description: providerDetail,
        detail: "Choose the AI provider, model, and API key for Edit Selection",
        action: "provider" as const,
      },
      {
        label: "Edit Review Surface",
        description: reviewSurface,
        detail: "Choose where selection edit diffs are reviewed",
        action: "reviewSurface" as const,
      },
      {
        label: "Agent Approval Mode",
        description: approvalLabel,
        detail: "Control when the ACP Agent asks for permission before acting",
        action: "approvalMode" as const,
      },
      {
        label: "Configure OpenCode Review",
        description: ".opencode/opencode.json",
        detail: "Enable per-edit approval prompts for OpenCode in this workspace",
        action: "opencodeReview" as const,
      },
      {
        label: "Open All AI Settings",
        description: "latexComfort.ai",
        detail: "Edit selection, provider, and agent settings in VS Code Settings",
        action: "openSettings" as const,
      },
    ],
    {
      title: "LaTeX Comfort AI: Configure AI",
      placeHolder: "Choose what to configure",
      ignoreFocusOut: true,
    },
  );
  if (!picked) return;

  switch (picked.action) {
    case "provider": {
      const { configureProvider } = await import("./model/vscode-settings");
      await configureProvider(context);
      return;
    }
    case "reviewSurface":
      await configureReviewSurface(supportsEditorInset);
      return;
    case "approvalMode":
      await configureAgentApprovalMode();
      return;
    case "opencodeReview":
      await configureOpenCodeReview();
      return;
    case "openSettings":
      await vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "latexComfort.ai",
      );
      return;
  }
}

export function registerCommands(
  context: vscode.ExtensionContext,
  controller: EditController,
  options: { supportsEditorInset: boolean } = { supportsEditorInset: false },
): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(COMMANDS.editSelection, () =>
      editSelection(controller).catch((error: unknown) => {
        void vscode.window.showErrorMessage(messageOf(error));
      }),
    ),
    vscode.commands.registerCommand(COMMANDS.configure, () =>
      configureAi(context, options.supportsEditorInset).catch(
        (error: unknown) => {
          void vscode.window.showErrorMessage(messageOf(error));
        },
      ),
    ),
  ];
}
