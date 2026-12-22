import * as path from "node:path";
import * as vscode from "vscode";
import {
  COMMANDS,
  type AgentUiAgentId,
  type AgentUiAuthMethod,
  type AgentUiContext,
  type AgentUiTurnSummary,
  type AgentWebviewToHostMessage,
} from "@latex-comfort/shared";
import { AgentTurnReview } from "./agent-review";
import { AgentCheckpointService } from "./checkpoints";
import { AgentProposalDiff } from "./proposal-diff";
import { registerOpenCodeReviewCommand } from "./opencode-review";
import { createInteractiveRuntime } from "./interactive-runtime";
import { findWorkspaceFiles } from "./file-mentions";
import { AgentPanelController } from "./panel-controller";
import { AgentPanelSurface } from "./panel-surface";
import { AgentThreadStore } from "./thread-store";
import type { AgentId, AgentApprovalMode, AgentSettings } from "./types";

const LAST_AGENT_KEY = "latexComfort.agent.lastAgent";
const VISIBLE_MODELS_KEY = "latexComfort.agent.visibleModels";

type StoredVisibleModels = Record<string, string[]>;

function readSettings(): AgentSettings {
  const config = vscode.workspace.getConfiguration("latexComfort.ai.agent");
  return {
    opencodePath: config.get("opencodePath", "opencode"),
    codexAcpPath: config.get("codexAcpPath", "codex-acp"),
    codexPath: config.get("codexPath", "codex"),
    opencodeModel: config.get("opencodeModel", ""),
    codexModel: config.get("codexModel", ""),
  };
}

function readApprovalMode(): AgentApprovalMode {
  const value = vscode.workspace
    .getConfiguration("latexComfort.ai.agent")
    .get<string>("approvalMode", "approval-required");
  return value === "full-access" || value === "auto"
    ? value
    : "approval-required";
}

function readReviewAutoOpen(): boolean {
  return vscode.workspace
    .getConfiguration("latexComfort.ai.agent")
    .get<boolean>("review.autoOpenDiff", false);
}

function workspaceDirectory(): string | undefined {
  return vscode.workspace.workspaceFolders?.find((folder) => folder.uri.scheme === "file")?.uri.fsPath;
}

function activeFileDirectory(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === "file" ? path.dirname(uri.fsPath) : undefined;
}

function editorContext(): AgentUiContext | undefined {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.uri.scheme !== "file") return undefined;
  if (editor.selection.isEmpty) return undefined;
  const name = path.basename(editor.document.uri.fsPath);
  const start = editor.selection.start.line + 1;
  const end = editor.selection.end.line + 1;
  return {
    label: `${name}:${start}${end === start ? "" : `-${end}`} · selection`,
    uri: editor.document.uri.toString(),
    line: start,
    character: editor.selection.start.character,
    selectedText: editor.document.getText(editor.selection).slice(0, 12_000),
  };
}

async function authenticateTerminal(
  agentId: AgentId,
  method: AgentUiAuthMethod,
): Promise<void> {
  const settings = readSettings();
  const definition =
    agentId === "opencode"
      ? {
          command: settings.opencodePath.trim() || "opencode",
          args: ["acp"],
          env: undefined,
        }
      : {
          command: settings.codexAcpPath.trim() || "codex-acp",
          args: [] as string[],
          env: { CODEX_PATH: settings.codexPath.trim() || "codex" },
        };
  const terminal = vscode.window.createTerminal({
    name: `${agentId === "opencode" ? "OpenCode" : "Codex"} Login`,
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
}

function containedPath(candidate: string): string | undefined {
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    if (folder.uri.scheme !== "file") continue;
    const root = folder.uri.fsPath;
    const absolute = path.isAbsolute(candidate)
      ? path.normalize(candidate)
      : path.resolve(root, candidate);
    const relative = path.relative(root, absolute);
    if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
      return absolute;
    }
  }
  return undefined;
}

async function openLocation(file: string, line?: number): Promise<void> {
  const absolute = containedPath(file);
  if (!absolute) {
    void vscode.window.showWarningMessage(
      "The agent referenced a file outside the open workspace.",
    );
    return;
  }
  const document = await vscode.workspace.openTextDocument(
    vscode.Uri.file(absolute),
  );
  const editor = await vscode.window.showTextDocument(document, {
    preview: false,
    preserveFocus: false,
  });
  if (line && line > 0) {
    const position = new vscode.Position(Math.max(0, line - 1), 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(
      new vscode.Range(position, position),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport,
    );
  }
}

function initialAgent(context: vscode.ExtensionContext): AgentId {
  const stored = context.workspaceState.get<string>(LAST_AGENT_KEY);
  return stored === "codex" ? "codex" : "opencode";
}

function readVisibleModels(
  context: vscode.ExtensionContext,
): Partial<Record<AgentId, string[]>> {
  const stored = context.globalState.get<StoredVisibleModels>(VISIBLE_MODELS_KEY);
  if (!stored) return {};
  const result: Partial<Record<AgentId, string[]>> = {};
  for (const agentId of ["opencode", "codex"] as const) {
    const values = stored[agentId];
    if (Array.isArray(values) && values.length > 0) {
      const models = [...new Set(values.filter((value) => typeof value === "string" && value))];
      if (models.length > 0) result[agentId] = models;
    }
  }
  return result;
}

export function registerAgentPanel(
  context: vscode.ExtensionContext,
): vscode.Disposable[] {
  const settings = readSettings();
  let visibleModels = readVisibleModels(context);
  const threadStore = new AgentThreadStore(context.globalStorageUri.fsPath);
  const checkpoints = new AgentCheckpointService(context.globalStorageUri.fsPath);
  let lastTextEditorColumn = vscode.ViewColumn.One;
  const turnReview = new AgentTurnReview(checkpoints, () => lastTextEditorColumn);
  const proposalDiff = new AgentProposalDiff(() => lastTextEditorColumn);
  const reviewStatus = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    98,
  );
  let pendingReviewTurn: AgentUiTurnSummary | undefined;
  let panel: AgentPanelSurface;
  let controller: AgentPanelController;

  const dispatch = async (message: AgentWebviewToHostMessage): Promise<void> => {
    switch (message.type) {
      case "agentSend":
        await controller.submit(message.text, message.attachments);
        return;
      case "agentCancel":
        await controller.cancel();
        return;
      case "agentNewThread":
        await controller.newThread();
        return;
      case "agentOpenThread":
        await controller.openThread(message.threadId);
        return;
      case "agentDeleteThread":
        await controller.deleteThread(message.threadId);
        return;
      case "agentSelectAgent":
        await controller.selectAgent(message.agentId);
        await context.workspaceState.update(LAST_AGENT_KEY, message.agentId);
        return;
      case "agentSelectConfig":
        await controller.selectConfig(message.configId, message.value);
        return;
      case "agentSetVisibleModels":
        await controller.setVisibleModels(message.values);
        return;
      case "agentResolvePermission":
        controller.resolvePermission(message.permissionId, message.optionId);
        return;
      case "agentSelectApprovalMode":
        await controller.setApprovalMode(message.mode);
        return;
      case "agentOpenPermissionDiff": {
        const diff = controller.permissionDiff(
          message.permissionId,
          message.index,
        );
        if (diff) await proposalDiff.open(diff);
        return;
      }
      case "agentConfigureOpenCodeReview":
        await vscode.commands.executeCommand(
          "latexComfort.ai.agent.configureReview",
        );
        return;
      case "agentAuthenticate":
        await controller.authenticate(message.methodId);
        return;
      case "agentOpenDiff":
        pendingReviewTurn = undefined;
        reviewStatus.hide();
        await turnReview.open(message.turnId, message.path);
        return;
      case "agentOpenTurnDiffs":
        pendingReviewTurn = undefined;
        reviewStatus.hide();
        await controller.openTurnDiffs(message.turnId);
        return;
      case "agentRestoreTurn": {
        const confirmed = await vscode.window.showWarningMessage(
          "Restore the files changed by this agent turn? Files modified since the turn will be left untouched.",
          { modal: true },
          "Restore turn",
        );
        if (confirmed !== "Restore turn") return;
        const result = await controller.restoreTurn(message.turnId);
        const detail = result.skipped.length
          ? `Skipped ${result.skipped.length} file(s) changed since the agent turn.`
          : undefined;
        void vscode.window.showInformationMessage(
          result.restored > 0
            ? `Restored ${result.restored} file(s) from the agent turn.${detail ? ` ${detail}` : ""}`
            : detail ?? "Nothing could be restored from this turn.",
        );
        return;
      }
      case "agentOpenLocation":
        await openLocation(message.path, message.line);
        return;
      case "agentOpenSettings":
        await vscode.commands.executeCommand(
          "workbench.action.openSettings",
          "latexComfort.ai.agent",
        );
        return;
      case "agentSearchFiles":
        panel.post({
          type: "agentFileMentions",
          requestId: message.requestId,
          files: await findWorkspaceFiles(message.query),
        });
        return;
      case "agentWebviewReady":
        return;
    }
  };

  panel = new AgentPanelSurface(
    context.extensionUri,
    dispatch,
    () => void controller.releaseIdleSession(),
  );
  controller = new AgentPanelController({
    settings,
    workspaceDirectory,
    activeFileDirectory,
    createRuntime: createInteractiveRuntime,
    onSnapshot: (snapshot) => panel.render(snapshot),
    authenticateTerminal,
    initialAgentId: initialAgent(context),
    initialApprovalMode: readApprovalMode(),
    onApprovalModeChanged: async (mode) => {
      await vscode.workspace
        .getConfiguration("latexComfort.ai.agent")
        .update("approvalMode", mode, vscode.ConfigurationTarget.Global);
    },
    initialModels: {
      ...(settings.opencodeModel?.trim()
        ? { opencode: settings.opencodeModel.trim() }
        : {}),
      ...(settings.codexModel?.trim()
        ? { codex: settings.codexModel.trim() }
        : {}),
    },
    initialVisibleModels: visibleModels,
    onVisibleModelsChanged: async (agentId, values) => {
      const next = { ...visibleModels };
      if (values) next[agentId] = values;
      else delete next[agentId];
      visibleModels = next;
      await context.globalState.update(VISIBLE_MODELS_KEY, next);
    },
    threadStore,
    checkpoints,
    onTurnChanges: (turn) => {
      if (readReviewAutoOpen()) {
        pendingReviewTurn = undefined;
        reviewStatus.hide();
        turnReview.openTurn(turn);
        return;
      }
      pendingReviewTurn = turn;
      reviewStatus.text = `$(diff) Review ${turn.changes.length} change${turn.changes.length === 1 ? "" : "s"}`;
      reviewStatus.tooltip = "Review the files changed by the latest agent turn.";
      reviewStatus.command = "latexComfort.ai.agent.reviewTurn";
      reviewStatus.show();
    },
  });

  const open = (): void => {
    controller.setContext(editorContext());
    panel.show();
    panel.render(controller.snapshot());
    void controller.prepare();
  };

  const refreshContext = (): void => {
    controller.setContext(editorContext());
  };

  return [
    vscode.commands.registerCommand(COMMANDS.openAgent, open),
    vscode.commands.registerCommand("latexComfort.ai.agent.reviewTurn", () => {
      const turn = pendingReviewTurn;
      if (!turn) return;
      pendingReviewTurn = undefined;
      reviewStatus.hide();
      turnReview.openTurn(turn);
    }),
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (editor && editor.document.uri.scheme !== "latex-comfort-agent-proposal") {
        lastTextEditorColumn = editor.viewColumn ?? lastTextEditorColumn;
      }
      refreshContext();
    }),
    vscode.window.onDidChangeTextEditorSelection(refreshContext),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("latexComfort.ai.agent")) return;
      if (event.affectsConfiguration("latexComfort.ai.agent.approvalMode")) {
        controller.syncApprovalMode(readApprovalMode());
      }
      void controller.updateSettings(readSettings()).catch(() => undefined);
    }),
    { dispose: () => void controller.dispose() },
    checkpoints,
    turnReview,
    proposalDiff,
    reviewStatus,
    registerOpenCodeReviewCommand(),
    panel,
  ];
}
