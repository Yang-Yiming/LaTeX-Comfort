import nodePath from "node:path";
import * as vscode from "vscode";
import type { AgentProposedDiff } from "./types";

const SCHEME = "latex-comfort-agent-proposal";
const MAX_CACHED_DOCUMENTS = 100;

export class ProposalContentProvider implements vscode.TextDocumentContentProvider {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  private readonly contents = new Map<string, string>();
  private readonly maxEntries: number;
  readonly onDidChange = this.changed.event;

  constructor(maxEntries = MAX_CACHED_DOCUMENTS) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  set(uri: vscode.Uri, content: string): void {
    const key = uri.toString();
    this.contents.delete(key);
    this.contents.set(key, content);
    while (this.contents.size > this.maxEntries) {
      const oldest = this.contents.keys().next().value;
      if (oldest === undefined) break;
      this.contents.delete(oldest);
    }
    this.changed.fire(uri);
  }

  delete(uri: vscode.Uri): void {
    this.contents.delete(uri.toString());
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? "";
  }

  dispose(): void {
    this.contents.clear();
    this.changed.dispose();
  }
}

/**
 * Shows a proposed edit before the agent writes it. Both sides are virtual
 * documents, so the diff is read-only and the workspace is untouched.
 */
export class AgentProposalDiff implements vscode.Disposable {
  private readonly provider = new ProposalContentProvider();
  private readonly registration: vscode.Disposable;
  private readonly closeSubscription: vscode.Disposable;
  private sequence = 0;

  constructor(
    private readonly viewColumn: () => vscode.ViewColumn = () =>
      vscode.ViewColumn.One,
  ) {
    this.registration = vscode.workspace.registerTextDocumentContentProvider(
      SCHEME,
      this.provider,
    );
    this.closeSubscription = vscode.workspace.onDidCloseTextDocument(
      (document) => {
        if (document.uri.scheme === SCHEME) {
          this.provider.delete(document.uri);
        }
      },
    );
  }

  async open(diff: AgentProposedDiff): Promise<void> {
    const id = `${++this.sequence}`;
    const name = encodeURIComponent(nodePath.basename(diff.path));
    const before = vscode.Uri.from({
      scheme: SCHEME,
      path: `/${id}/before/${name}`,
    });
    const after = vscode.Uri.from({
      scheme: SCHEME,
      path: `/${id}/after/${name}`,
    });
    this.provider.set(before, diff.oldText ?? "");
    this.provider.set(after, diff.newText);
    await vscode.commands.executeCommand(
      "vscode.diff",
      before,
      after,
      `${nodePath.basename(diff.path)} · Proposed edit`,
      {
        preview: true,
        preserveFocus: false,
        viewColumn: this.viewColumn(),
      },
    );
  }

  dispose(): void {
    this.closeSubscription.dispose();
    this.registration.dispose();
    this.provider.dispose();
  }
}
