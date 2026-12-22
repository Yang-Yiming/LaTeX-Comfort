import * as vscode from "vscode";
import { isLatexPath, TEX_EXTENSIONS } from "../../shared/latex-document";
import {
  listFolderFiles,
  readFilesWithOverlay,
  relativeToFolder,
  resolveFolderUri,
} from "../../shared/workspace-files";
import { parseBibliographyLenient } from "../papers/bibtex";
import {
  runSubmissionPreflight,
  type PreflightCategory,
  type PreflightIssue,
} from "./checks";

export const RUN_PREFLIGHT_COMMAND = "latexComfort.preflight.run";

const CATEGORY_LABELS: Record<PreflightCategory, string> = {
  arxiv: "arXiv & Assets",
  references: "References & Citations",
  anonymity: "Anonymity",
  todos: "TODOs & Drafts",
};

const CATEGORY_ORDER: readonly PreflightCategory[] = [
  "arxiv",
  "references",
  "anonymity",
  "todos",
];

type IssueQuickPickItem = vscode.QuickPickItem & {
  issue?: PreflightIssue;
};

function severityIcon(severity: PreflightIssue["severity"]): vscode.ThemeIcon {
  if (severity === "error") {
    return new vscode.ThemeIcon("error", new vscode.ThemeColor("errorForeground"));
  }
  if (severity === "warning") {
    return new vscode.ThemeIcon("warning", new vscode.ThemeColor("editorWarning.foreground"));
  }
  return new vscode.ThemeIcon("info", new vscode.ThemeColor("editorInfo.foreground"));
}

async function runPreflightCommand(): Promise<void> {
  const active = vscode.window.activeTextEditor;
  const folder = (active ? vscode.workspace.getWorkspaceFolder(active.document.uri) : undefined)
    ?? vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    void vscode.window.showInformationMessage("Open a workspace folder before running Submission Preflight.");
    return;
  }

  const { uris: allUris, unreadableRoot } = await listFolderFiles(folder, { maxResults: 5000 });

  const projectFilesSet = new Set<string>();
  const readableUris: vscode.Uri[] = [];
  let hasBbl = false;

  for (const uri of allUris) {
    const rel = relativeToFolder(uri, folder);
    if (!rel) continue;
    projectFilesSet.add(rel);
    const lower = rel.toLowerCase();
    if (lower.endsWith(".bbl")) {
      hasBbl = true;
    } else if (isLatexPath(rel) || lower.endsWith(".bib")) {
      readableUris.push(uri);
    }
  }

  const readableFiles = await readFilesWithOverlay(folder, readableUris, {
    extensions: [...TEX_EXTENSIONS, ".bib"],
  });

  const texFiles: Array<{ path: string; content: string }> = [];
  const bibKeys = new Set<string>();
  let hasBib = false;

  for (const file of readableFiles) {
    projectFilesSet.add(file.relativePath);
    if (isLatexPath(file.relativePath)) {
      texFiles.push({ path: file.relativePath, content: file.content });
    } else if (file.relativePath.toLowerCase().endsWith(".bib")) {
      hasBib = true;
      for (const entry of parseBibliographyLenient(file.content).entries) {
        bibKeys.add(entry.key);
      }
    }
  }

  if (unreadableRoot && texFiles.length === 0) {
    const workspaceKind = folder.uri.scheme === "file" ? "workspace" : "virtual workspace";
    void vscode.window.showWarningMessage(
      `Could not enumerate files in this ${workspaceKind} (${folder.uri.scheme}://) for Submission Preflight.`,
    );
    return;
  }

  if (texFiles.length === 0) {
    void vscode.window.showInformationMessage("No .tex or .ltx files found in this workspace folder.");
    return;
  }

  const issues = runSubmissionPreflight({
    texFiles,
    ...(hasBib ? { bibKeys } : {}),
    projectFiles: [...projectFilesSet],
    hasBbl,
  });

  if (issues.length === 0) {
    void vscode.window.showInformationMessage("Submission preflight passed with no issues.");
    return;
  }

  const items: IssueQuickPickItem[] = [];
  for (const category of CATEGORY_ORDER) {
    const group = issues.filter((issue) => issue.category === category);
    if (group.length === 0) continue;
    items.push({
      label: CATEGORY_LABELS[category],
      kind: vscode.QuickPickItemKind.Separator,
    });
    for (const issue of group) {
      items.push({
        label: issue.message,
        description: issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ""}` : undefined,
        detail: issue.detail,
        iconPath: severityIcon(issue.severity),
        issue,
      });
    }
  }

  const errors = issues.filter((issue) => issue.severity === "error").length;
  const warnings = issues.filter((issue) => issue.severity === "warning").length;
  const picked = await vscode.window.showQuickPick(items, {
    title: `Submission Preflight (${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"})`,
    placeHolder: "Select an issue to jump to its location",
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked?.issue?.file) return;

  const targetUri = resolveFolderUri(folder, picked.issue.file);
  if (!targetUri) return;
  const doc = await vscode.workspace.openTextDocument(targetUri);
  const editor = await vscode.window.showTextDocument(doc, { preview: true });
  const line = Math.max(0, (picked.issue.line ?? 1) - 1);
  const range = new vscode.Range(line, 0, line, 0);
  editor.selection = new vscode.Selection(range.start, range.start);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

export function registerPreflightCommands(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(RUN_PREFLIGHT_COMMAND, () => void runPreflightCommand()),
  ];
}
