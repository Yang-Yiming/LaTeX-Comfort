import * as path from "node:path";
import * as vscode from "vscode";
import { getAgentDefinition } from "./definitions";
import type {
  AgentApprovalMode,
  AgentAuthMethod,
  AgentId,
  AgentSettings,
} from "./types";

export function readAgentSettings(): AgentSettings {
  const config = vscode.workspace.getConfiguration("latexComfort.ai.agent");
  return {
    opencodePath: config.get("opencode.path", "opencode"),
    codexAcpPath: config.get("codex.acpPath", "codex-acp"),
    codexPath: config.get("codex.path", "codex"),
    opencodeModel: config.get("opencode.model", ""),
    codexModel: config.get("codex.model", ""),
  };
}

export function readAgentApprovalMode(): AgentApprovalMode {
  const value = vscode.workspace
    .getConfiguration("latexComfort.ai.agent")
    .get<string>("approvalMode", "approval-required");
  return value === "full-access" || value === "auto"
    ? value
    : "approval-required";
}

export function workspaceDirectory(): string | undefined {
  return vscode.workspace.workspaceFolders?.find(
    (folder) => folder.uri.scheme === "file",
  )?.uri.fsPath;
}

export function activeFileDirectory(): string | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  return uri?.scheme === "file" ? path.dirname(uri.fsPath) : undefined;
}

export async function authenticateInTerminal(
  agentId: AgentId,
  method: AgentAuthMethod,
  settings: AgentSettings = readAgentSettings(),
): Promise<void> {
  const definition = getAgentDefinition(agentId, settings);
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
}
