import { randomBytes } from "node:crypto";
import { posix } from "node:path";
import * as vscode from "vscode";
import { PAPER_COMMANDS } from "@latex-comfort/shared";
import { addConfirmationText, candidateQuickPick } from "./add-flow";
import { parseBibliographyLenient } from "./bibtex";
import { uniqueCitationKey } from "./citation-key";
import {
  citationCompletionContext,
  citationKeyAtPosition,
  citationKeyRenameRanges,
  citationOccurrences,
  type CitationOccurrence,
} from "./citations";
import {
  appendEntryText,
  citationText,
  findBibtexKeyRange,
  normalizeCiteCommand,
  renameBibtexKey,
  validateCitationKey,
} from "./edit";
import { bibliographyReferences, chooseBibliography } from "./locator";
import { buildPaperRecords, findDuplicate, findDuplicateMatch, type PaperRecord } from "./model";
import {
  detectReferenceInput,
  resolveDoi,
  resolveReference,
  searchTitleCandidates,
  type ResolvedReference,
  type ResolverDeps,
  type TitleCandidate,
} from "./resolver";
import { paperLinkTarget, searchPaperItem } from "./tree";
import { papersWebviewHtml } from "./webview-html";
import {
  parsePapersWebviewMessage,
  type PaperFilter,
  type PapersHostMessage,
  type PaperSort,
  type PapersWebviewState,
} from "./webview-protocol";

const VIEW_ID = "latexComfort.papers";
const CONFIG_SECTION = "latexComfort.papers";
const BIB_STATE_KEY = "latexComfort.papers.bibliographyByFolder";
const EXCLUDE = "**/{node_modules,.git}/**";
const EXCLUDED_DIRS = new Set(["node_modules", ".git"]);
const LATEX_LANGUAGES = new Set(["latex", "tex", "latex-expl3"]);
const LATEX_DOCUMENT_SELECTOR: vscode.DocumentSelector = [
  { language: "latex" },
  { language: "tex" },
  { language: "latex-expl3" },
];

function isLatexDocument(document: vscode.TextDocument): boolean {
  const path = document.uri.path || document.fileName;
  return LATEX_LANGUAGES.has(document.languageId) || /\.(?:tex|ltx)$/iu.test(path);
}

function isBibDocument(document: vscode.TextDocument): boolean {
  const path = document.uri.path || document.fileName;
  return document.languageId === "bibtex" || /\.bib$/iu.test(path);
}

export class PapersController implements vscode.WebviewViewProvider, vscode.Disposable {
  private webviewView: vscode.WebviewView | undefined;
  private bibliographyUri: vscode.Uri | undefined;
  private currentFolder: vscode.WorkspaceFolder | undefined;
  private papers: PaperRecord[] = [];
  private parseErrors: Array<{ line: number; reason: string; key?: string }> = [];
  private discoveredCount = 0;
  private status: PapersWebviewState["status"] = "loading";
  private statusMessage: string | undefined;
  private filter: PaperFilter = "all";
  private sort: PaperSort = "author";
  private pendingCandidates = new Map<string, TitleCandidate>();
  private generation = 0;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly workspaceState?: vscode.Memento,
  ) {}

  start(): vscode.Disposable[] {
    const bibWatcher = vscode.workspace.createFileSystemWatcher("**/*.bib");
    const texWatcher = vscode.workspace.createFileSystemWatcher("**/*.{tex,ltx}");
    const disposables: vscode.Disposable[] = [
      this,
      vscode.window.registerWebviewViewProvider(VIEW_ID, this, {
        webviewOptions: { retainContextWhenHidden: true },
      }),
      bibWatcher,
      texWatcher,
      bibWatcher.onDidCreate(() => this.scheduleRefresh()),
      bibWatcher.onDidChange(() => this.scheduleRefresh()),
      bibWatcher.onDidDelete(() => this.scheduleRefresh()),
      texWatcher.onDidCreate(() => this.scheduleRefresh()),
      texWatcher.onDidChange(() => this.scheduleRefresh()),
      texWatcher.onDidDelete(() => this.scheduleRefresh()),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (isLatexDocument(document) || isBibDocument(document)) {
          this.scheduleRefresh();
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (event.contentChanges.length === 0) return;
        const document = event.document;
        if (this.bibliographyUri && document.uri.toString() === this.bibliographyUri.toString()) {
          this.scheduleRefresh();
          return;
        }
        if (
          this.currentFolder
          && isLatexDocument(document)
          && vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() === this.currentFolder.uri.toString()
        ) {
          this.scheduleRefresh(300);
        }
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        if (
          (this.bibliographyUri && document.uri.toString() === this.bibliographyUri.toString())
          || (this.currentFolder
            && isLatexDocument(document)
            && vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() === this.currentFolder.uri.toString())
        ) {
          this.scheduleRefresh();
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (!editor || !isLatexDocument(editor.document)) return;
        const folder = vscode.workspace.getWorkspaceFolder(editor.document.uri);
        const sameFolder = folder?.uri.toString() === this.currentFolder?.uri.toString();
        if (!sameFolder || !this.bibliographyUri || bibliographyReferences(editor.document.getText()).length > 0) {
          this.scheduleRefresh();
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.scheduleRefresh()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(`${CONFIG_SECTION}.bibliographyPath`)) {
          this.scheduleRefresh();
        }
        if (event.affectsConfiguration(`${CONFIG_SECTION}.defaultCiteCommand`)) {
          this.postState();
        }
      }),
      vscode.languages.registerCompletionItemProvider(
        LATEX_DOCUMENT_SELECTOR,
        {
          provideCompletionItems: (document, position) => this.provideCompletionItems(document, position),
        },
        "{",
        ",",
        " ",
      ),
      vscode.languages.registerHoverProvider(
        LATEX_DOCUMENT_SELECTOR,
        { provideHover: (document, position) => this.provideHover(document, position) },
      ),
      vscode.languages.registerDefinitionProvider(
        LATEX_DOCUMENT_SELECTOR,
        { provideDefinition: (document, position) => this.provideDefinition(document, position) },
      ),
      vscode.languages.registerRenameProvider(
        LATEX_DOCUMENT_SELECTOR,
        {
          prepareRename: (document, position, token) => this.prepareRename(document, position, token),
          provideRenameEdits: (document, position, newName, token) =>
            this.provideRenameEdits(document, position, newName, token),
        },
      ),
      vscode.commands.registerCommand(PAPER_COMMANDS.refresh, () => this.refresh()),
      vscode.commands.registerCommand(PAPER_COMMANDS.add, () => this.triggerAdd()),
      vscode.commands.registerCommand(PAPER_COMMANDS.search, () => this.search()),
      vscode.commands.registerCommand(PAPER_COMMANDS.filter, () => this.chooseFilter()),
      vscode.commands.registerCommand(PAPER_COMMANDS.insertCitation, (paper?: PaperRecord) => this.insertCitation(paper)),
      vscode.commands.registerCommand(PAPER_COMMANDS.openEntry, (paper?: PaperRecord) => this.openEntry(paper)),
      vscode.commands.registerCommand(PAPER_COMMANDS.copyKey, (paper?: PaperRecord) => this.copyKey(paper)),
      vscode.commands.registerCommand(PAPER_COMMANDS.renameKey, (paper?: PaperRecord) => this.renameKey(paper)),
      vscode.commands.registerCommand(PAPER_COMMANDS.openLink, (paper?: PaperRecord) => this.openLink(paper)),
      vscode.commands.registerCommand(PAPER_COMMANDS.selectBibliography, () => this.selectBibliography()),
    ];

    this.scheduleRefresh();
    return disposables;
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.webviewView = webviewView;
    const distUri = vscode.Uri.joinPath(this.extensionUri, "dist");
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [distUri],
    };
    const scriptUri = webviewView.webview.asWebviewUri(
      vscode.Uri.joinPath(distUri, "papers-webview.js"),
    );
    const styleUri = webviewView.webview.asWebviewUri(
      vscode.Uri.joinPath(distUri, "papers-webview.css"),
    );
    webviewView.webview.html = papersWebviewHtml({
      cspSource: webviewView.webview.cspSource,
      scriptUri: scriptUri.toString(),
      styleUri: styleUri.toString(),
      nonce: randomBytes(16).toString("base64url"),
    });

    webviewView.webview.onDidReceiveMessage((raw: unknown) => {
      const message = parsePapersWebviewMessage(raw);
      if (!message) return;
      void this.handleWebviewMessage(message);
    });
    webviewView.onDidDispose(() => {
      if (this.webviewView === webviewView) {
        this.webviewView = undefined;
      }
    });
    this.postState();
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
  }

  private defaultCiteCommand(scope?: vscode.Uri): string {
    const target = scope ?? this.currentFolder?.uri;
    const raw = target
      ? vscode.workspace.getConfiguration(CONFIG_SECTION, target).get<string>("defaultCiteCommand")
      : vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>("defaultCiteCommand");
    return normalizeCiteCommand(raw);
  }

  private postToWebview(message: PapersHostMessage): void {
    void this.webviewView?.webview.postMessage(message);
  }

  private postState(): void {
    const folder = this.currentFolder;
    const bibliographyLabel = this.bibliographyUri
      ? this.relativeToFolder(this.bibliographyUri, folder)
      : "";
    const folderLabel = (vscode.workspace.workspaceFolders?.length ?? 0) > 1 && folder
      ? folder.name
      : undefined;
    this.postToWebview({
      type: "state",
      state: {
        status: this.status,
        bibliographyLabel,
        ...(folderLabel ? { folderLabel } : {}),
        discoveredCount: this.discoveredCount,
        papers: this.papers,
        errors: this.parseErrors,
        ...(this.statusMessage ? { message: this.statusMessage } : {}),
        filter: this.filter,
        sort: this.sort,
        defaultCiteCommand: this.defaultCiteCommand(),
      },
    });
  }

  private async triggerAdd(): Promise<void> {
    if (this.webviewView) {
      this.webviewView.show?.(true);
      this.postToWebview({ type: "openAddDrawer" });
      return;
    }
    await this.addPaper();
  }

  private async handleWebviewMessage(message: NonNullable<ReturnType<typeof parsePapersWebviewMessage>>): Promise<void> {
    switch (message.type) {
      case "ready":
        this.postState();
        return;
      case "insertCitation": {
        const paper = this.paperByKey(message.key);
        if (paper) await this.insertCitation(paper);
        return;
      }
      case "openEntry": {
        if (message.line && this.bibliographyUri) {
          await this.openUriAtLine(this.bibliographyUri, message.line);
          return;
        }
        const paper = message.key ? this.paperByKey(message.key) : undefined;
        if (paper) await this.openEntry(paper);
        return;
      }
      case "openLocation": {
        if (!this.currentFolder) return;
        const uri = vscode.Uri.joinPath(this.currentFolder.uri, ...message.file.split("/"));
        await this.openUriAtLine(uri, message.line);
        return;
      }
      case "copyKey": {
        const paper = this.paperByKey(message.key);
        if (paper) await this.copyKey(paper);
        return;
      }
      case "renameKey": {
        const paper = this.paperByKey(message.key);
        if (paper) await this.renameKey(paper);
        return;
      }
      case "openLink": {
        const paper = this.paperByKey(message.key);
        if (paper) await this.openLink(paper);
        return;
      }
      case "refresh":
        await this.refresh();
        return;
      case "selectBibliography":
        await this.selectBibliography();
        return;
      case "setFilter":
        this.filter = message.filter;
        this.postState();
        return;
      case "setSort":
        this.sort = message.sort;
        this.postState();
        return;
      case "lookupAdd":
        await this.handleWebviewLookup(message.input);
        return;
      case "selectTitleCandidate":
        await this.handleWebviewCandidate(message.doi);
        return;
      case "confirmAdd":
        await this.handleWebviewConfirmAdd(message.bibtex, message.key, message.insertAfter);
        return;
    }
  }

  private async openUriAtLine(uri: vscode.Uri, lineNumber: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document, { preview: true });
    const line = Math.max(0, lineNumber - 1);
    const range = new vscode.Range(line, 0, line, 0);
    editor.selection = new vscode.Selection(range.start, range.start);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private async handleWebviewLookup(input: string): Promise<void> {
    try {
      if (detectReferenceInput(input) === "title") {
        const candidates = await this.withRequestTimeout(8_000, (signal) =>
          searchTitleCandidates(input, this.resolverDeps(signal)),
        );
        if (!candidates.length) {
          this.postToWebview({
            type: "addLookupResult",
            result: { kind: "error", message: "Crossref did not find a matching paper." },
          });
          return;
        }
        this.pendingCandidates.clear();
        for (const candidate of candidates) {
          this.pendingCandidates.set(candidate.doi, candidate);
        }
        this.postToWebview({
          type: "addLookupResult",
          result: { kind: "candidates", candidates },
        });
        return;
      }
      const resolved = await this.withRequestTimeout(8_000, (signal) =>
        resolveReference(input, this.resolverDeps(signal)),
      );
      await this.presentResolvedPreview(resolved);
    } catch (error) {
      this.postToWebview({
        type: "addLookupResult",
        result: { kind: "error", message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async handleWebviewCandidate(doi: string): Promise<void> {
    try {
      const resolved: ResolvedReference = await this.withRequestTimeout(8_000, async (signal) => ({
        ...(await resolveDoi(doi, this.resolverDeps(signal))),
        kind: "title" as const,
      }));
      await this.presentResolvedPreview(resolved);
    } catch (error) {
      this.postToWebview({
        type: "addLookupResult",
        result: { kind: "error", message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private async presentResolvedPreview(resolved: ResolvedReference): Promise<void> {
    if (!this.bibliographyUri) {
      await this.refresh(this.currentFolder);
    }
    const match = findDuplicateMatch(this.papers, {
      ...(resolved.kind === "bibtex" ? { key: resolved.key } : {}),
      title: resolved.title,
      year: resolved.year,
      doi: resolved.doi,
      arxivId: resolved.arxivId,
    });
    if (match) {
      this.postToWebview({
        type: "addLookupResult",
        result: { kind: "duplicate", paper: match.paper, reason: match.reason },
      });
      return;
    }
    const key = uniqueCitationKey(resolved.key, new Set(this.papers.map((paper) => paper.key)));
    const bibtex = key !== resolved.key ? renameBibtexKey(resolved.bibtex, key) : resolved.bibtex;
    this.postToWebview({
      type: "addLookupResult",
      result: {
        kind: "preview",
        preview: {
          kind: resolved.kind,
          key,
          title: resolved.title,
          authors: resolved.authors,
          year: resolved.year,
          ...(resolved.doi ? { doi: resolved.doi } : {}),
          ...(resolved.arxivId ? { arxivId: resolved.arxivId } : {}),
          ...(resolved.url ? { url: resolved.url } : {}),
          bibtex,
        },
      },
    });
  }

  private async handleWebviewConfirmAdd(
    rawBibtex: string,
    requestedKey: string,
    insertAfter: boolean,
  ): Promise<void> {
    try {
      if (!this.bibliographyUri) {
        await this.refresh(this.currentFolder);
      }
      if (!this.bibliographyUri) {
        this.postToWebview({
          type: "addLookupResult",
          result: { kind: "error", message: "Select a project bibliography before adding a paper." },
        });
        return;
      }
      const key = uniqueCitationKey(requestedKey, new Set(this.papers.map((paper) => paper.key)));
      const bibtex = renameBibtexKey(rawBibtex, key);
      const document = await vscode.workspace.openTextDocument(this.bibliographyUri);
      const before = document.getText();
      const after = appendEntryText(before, bibtex);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        document.uri,
        new vscode.Range(document.positionAt(0), document.positionAt(before.length)),
        after,
      );
      if (!await vscode.workspace.applyEdit(edit)) {
        this.postToWebview({
          type: "addLookupResult",
          result: { kind: "error", message: "The bibliography changed and the paper was not added." },
        });
        return;
      }
      await document.save();
      await this.refresh(this.currentFolder);
      const added = this.paperByKey(key);
      this.postToWebview({
        type: "addLookupResult",
        result: { kind: "added", key, title: added?.title ?? key },
      });
      if (insertAfter && added) {
        await this.insertCitation(added);
      }
    } catch (error) {
      this.postToWebview({
        type: "addLookupResult",
        result: { kind: "error", message: error instanceof Error ? error.message : String(error) },
      });
    }
  }

  private scheduleRefresh(delayMs = 150): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, delayMs);
  }

  private async refresh(folderOverride?: vscode.WorkspaceFolder): Promise<void> {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    const generation = ++this.generation;
    const active = this.activeLatexEditor();
    const activeFolder = active ? vscode.workspace.getWorkspaceFolder(active.document.uri) : undefined;
    const folder = folderOverride
      ?? activeFolder
      ?? this.currentFolder
      ?? vscode.workspace.workspaceFolders?.[0];
    if (!folder) {
      this.currentFolder = undefined;
      this.setPapers([], undefined, undefined, "no-workspace", 0, [], "Open a workspace folder to use Papers.");
      return;
    }
    this.currentFolder = folder;

    try {
      const discoveredUris = await this.findFolderFiles(folder, "**/*.bib", [".bib"], 2000);
      const discovered = discoveredUris.map((uri) => this.relativeToFolder(uri, folder));
      if (generation !== this.generation) return;

      const activeInFolder = active && vscode.workspace.getWorkspaceFolder(active.document.uri)?.uri.toString() === folder.uri.toString()
        ? active
        : undefined;
      const configured = (vscode.workspace
        .getConfiguration(CONFIG_SECTION, folder.uri)
        .get<string>("bibliographyPath") ?? "").trim()
        || this.savedBibliography(folder)
        || "";
      const remembered = this.bibliographyUri
        && vscode.workspace.getWorkspaceFolder(this.bibliographyUri)?.uri.toString() === folder.uri.toString()
        ? this.relativeToFolder(this.bibliographyUri, folder)
        : undefined;
      const selected = chooseBibliography({
        configured,
        activeSource: activeInFolder?.document.getText(),
        activePath: activeInFolder
          ? this.relativeToFolder(activeInFolder.document.uri, folder)
          : undefined,
        discovered,
        remembered,
      });
      if (!selected) {
        this.setPapers([], undefined, folder, "no-bibliography", discovered.length, [], "No project bibliography found. Run LaTeX Comfort: Select Bibliography.");
        return;
      }

      const uri = vscode.Uri.joinPath(folder.uri, ...selected.split("/"));
      const source = await this.readText(uri);
      const index = buildPaperRecords(selected, source);
      const occurrencesByKey = await this.scanCitationOccurrences(folder);
      if (generation !== this.generation) return;

      const papers = index.papers.map((paper) => {
        const occs = occurrencesByKey.get(paper.key.toLowerCase()) ?? [];
        return {
          ...paper,
          uses: occs.length,
          ...(occs.length ? { occurrences: occs.slice(0, 50) } : {}),
        };
      });
      const message = index.errors.length
        ? `Could not read ${selected} at line ${index.errors[0]!.line}.`
        : papers.length
          ? undefined
          : `No entries in ${selected}.`;
      this.setPapers(papers, uri, folder, "ready", discovered.length, index.errors, message);
    } catch (error) {
      if (generation !== this.generation) return;
      const message = error instanceof Error ? error.message : String(error);
      this.setPapers([], undefined, folder, "error", 0, [], `Could not read the bibliography: ${message}`);
    }
  }

  private relativeToFolder(uri: vscode.Uri, folder?: vscode.WorkspaceFolder): string {
    if (folder && uri.scheme === folder.uri.scheme && uri.authority === folder.uri.authority) {
      const relative = posix.relative(folder.uri.path, uri.path);
      if (relative && !relative.startsWith("..")) return relative;
    }
    return vscode.workspace.asRelativePath(uri, false).replace(/\\/g, "/");
  }

  private async findFolderFiles(
    folder: vscode.WorkspaceFolder,
    glob: string,
    extensions: readonly string[],
    maxResults: number,
  ): Promise<vscode.Uri[]> {
    if (folder.uri.scheme === "file") {
      return vscode.workspace.findFiles(new vscode.RelativePattern(folder, glob), EXCLUDE, maxResults);
    }

    const results: vscode.Uri[] = [];
    const queue: Array<{ uri: vscode.Uri; depth: number }> = [{ uri: folder.uri, depth: 0 }];
    const maxDepth = 20;

    while (queue.length > 0 && results.length < maxResults) {
      const next = queue.shift()!;
      let entries: [string, vscode.FileType][];
      try {
        entries = await vscode.workspace.fs.readDirectory(next.uri);
      } catch {
        continue;
      }

      for (const [name, type] of entries) {
        if (results.length >= maxResults) break;
        const isSymlink = (type & vscode.FileType.SymbolicLink) !== 0;
        const isDir = (type & vscode.FileType.Directory) !== 0;
        const isFile = (type & vscode.FileType.File) !== 0;
        if (isDir && !isSymlink) {
          if (!EXCLUDED_DIRS.has(name) && next.depth < maxDepth) {
            queue.push({ uri: vscode.Uri.joinPath(next.uri, name), depth: next.depth + 1 });
          }
          continue;
        }
        if (isFile || (!isDir && !isSymlink)) {
          const lower = name.toLowerCase();
          if (extensions.some((ext) => lower.endsWith(ext))) {
            results.push(vscode.Uri.joinPath(next.uri, name));
          }
        }
      }
    }

    return results;
  }

  private savedBibliography(folder: vscode.WorkspaceFolder): string | undefined {
    const map = this.workspaceState?.get<Record<string, string>>(BIB_STATE_KEY);
    return map?.[folder.uri.toString()];
  }

  private async saveBibliographyInState(folder: vscode.WorkspaceFolder, relative: string): Promise<void> {
    if (!this.workspaceState) return;
    const map = { ...(this.workspaceState.get<Record<string, string>>(BIB_STATE_KEY) ?? {}) };
    map[folder.uri.toString()] = relative;
    await this.workspaceState.update(BIB_STATE_KEY, map);
  }

  private openDocumentsByUri(): Map<string, vscode.TextDocument> {
    const map = new Map<string, vscode.TextDocument>();
    for (const document of vscode.workspace.textDocuments) {
      if (!document.isClosed) {
        map.set(document.uri.toString(), document);
      }
    }
    return map;
  }

  private async readText(
    uri: vscode.Uri,
    openDocs?: ReadonlyMap<string, vscode.TextDocument>,
  ): Promise<string> {
    const open = openDocs
      ? openDocs.get(uri.toString())
      : vscode.workspace.textDocuments.find(
          (document) => !document.isClosed && document.uri.toString() === uri.toString(),
        );
    if (open) return open.getText();
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  }

  private async collectFolderLatexUris(folder: vscode.WorkspaceFolder): Promise<vscode.Uri[]> {
    const discovered = await this.findFolderFiles(folder, "**/*.{tex,ltx}", [".tex", ".ltx"], 5000);
    const byUri = new Map<string, vscode.Uri>();
    for (const uri of discovered) {
      byUri.set(uri.toString(), uri);
    }
    const folderKey = folder.uri.toString();
    for (const document of vscode.workspace.textDocuments) {
      if (document.isClosed || !isLatexDocument(document)) continue;
      if (vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() !== folderKey) continue;
      const relative = this.relativeToFolder(document.uri, folder);
      if (relative.split("/").some((segment) => EXCLUDED_DIRS.has(segment))) continue;
      byUri.set(document.uri.toString(), document.uri);
    }
    return [...byUri.values()];
  }

  private async scanCitationOccurrences(folder: vscode.WorkspaceFolder): Promise<Map<string, CitationOccurrence[]>> {
    const all = new Map<string, CitationOccurrence[]>();
    const openDocs = this.openDocumentsByUri();
    const files = await this.collectFolderLatexUris(folder);
    for (let start = 0; start < files.length; start += 32) {
      const batch = files.slice(start, start + 32);
      const texts = await Promise.all(batch.map(async (uri) => {
        try {
          return {
            file: this.relativeToFolder(uri, folder),
            text: await this.readText(uri, openDocs),
          };
        } catch {
          return { file: "", text: "" };
        }
      }));
      for (const item of texts) {
        if (!item.text) continue;
        for (const [key, list] of citationOccurrences(item.text, item.file)) {
          const existing = all.get(key) ?? [];
          existing.push(...list);
          all.set(key, existing);
        }
      }
    }
    return all;
  }

  private activeLatexEditor(): vscode.TextEditor | undefined {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return undefined;
    return isLatexDocument(editor.document) ? editor : undefined;
  }

  private setPapers(
    papers: PaperRecord[],
    uri: vscode.Uri | undefined,
    folder: vscode.WorkspaceFolder | undefined,
    status: PapersWebviewState["status"],
    discoveredCount: number,
    errors: Array<{ line: number; reason: string; key?: string }>,
    message: string | undefined,
  ): void {
    this.papers = papers;
    this.bibliographyUri = uri;
    this.currentFolder = folder;
    this.status = status;
    this.discoveredCount = discoveredCount;
    this.parseErrors = errors;
    this.statusMessage = message;
    this.postState();
  }

  private paperByKey(key: string): PaperRecord | undefined {
    const normalized = key.toLowerCase();
    return this.papers.find((paper) => paper.key.toLowerCase() === normalized);
  }

  private async ensureLibraryFor(document: vscode.TextDocument): Promise<boolean> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (!folder) return false;
    if (
      this.currentFolder?.uri.toString() !== folder.uri.toString()
      || !this.bibliographyUri
    ) {
      await this.refresh(folder);
    }
    return Boolean(this.bibliographyUri);
  }

  private async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[]> {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    const context = citationCompletionContext(prefix);
    if (!context) return [];
    if (!await this.ensureLibraryFor(document)) return [];
    const query = context.query.toLowerCase();
    const existing = new Set([...context.existingKeys].map((key) => key.toLowerCase()));

    return this.papers
      .filter((paper) => !existing.has(paper.key.toLowerCase()))
      .filter((paper) => !query || paper.haystack.includes(query))
      .sort((left, right) => {
        const leftPrefix = left.key.toLowerCase().startsWith(query) ? 0 : 1;
        const rightPrefix = right.key.toLowerCase().startsWith(query) ? 0 : 1;
        return leftPrefix - rightPrefix
          || left.firstAuthor.localeCompare(right.firstAuthor)
          || right.year.localeCompare(left.year, undefined, { numeric: true })
          || left.title.localeCompare(right.title);
      })
      .map((paper) => {
        const item = new vscode.CompletionItem(paper.key, vscode.CompletionItemKind.Reference);
        item.insertText = paper.key;
        item.filterText = [paper.key, paper.title, paper.authors, paper.year, paper.venue].filter(Boolean).join(" ");
        item.sortText = `${paper.key.toLowerCase().startsWith(query) ? "0" : "1"}${paper.firstAuthor}${paper.year}${paper.key}`;
        item.detail = [paper.title, [paper.firstAuthor, paper.year].filter(Boolean).join(" · ")].filter(Boolean).join(" · ");
        item.documentation = new vscode.MarkdownString([
          `**${paper.title}**`,
          "",
          [paper.authors, paper.year].filter(Boolean).join(" · "),
          paper.venue,
          `Citation key: \`${paper.key}\``,
        ].filter(Boolean).join("\n\n"));
        item.range = new vscode.Range(
          position.line,
          context.replaceFrom,
          position.line,
          position.character,
        );
        return item;
      });
  }

  private async provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Hover | undefined> {
    if (!await this.ensureLibraryFor(document)) return;
    const citation = citationKeyAtPosition(document.getText(), document.offsetAt(position));
    const paper = citation ? this.paperByKey(citation.key) : undefined;
    if (!citation || !paper) return;
    const markdown = new vscode.MarkdownString();
    markdown.appendMarkdown(`**${paper.title}**\n\n`);
    if (paper.authors) markdown.appendMarkdown(`${paper.authors}  \n`);
    if (paper.venue || paper.year) {
      markdown.appendMarkdown(`${[paper.venue, paper.year].filter(Boolean).join(" · ")}  \n`);
    }
    markdown.appendMarkdown(`\nCitation key: \`${paper.key}\`  \n`);
    if (paper.doi) markdown.appendMarkdown(`DOI: ${paper.doi}  \n`);
    if (paper.arxivId) markdown.appendMarkdown(`arXiv: ${paper.arxivId}  \n`);
    markdown.appendMarkdown(`Cited ${paper.uses ?? 0} time${paper.uses === 1 ? "" : "s"} in this project.`);
    return new vscode.Hover(
      markdown,
      new vscode.Range(document.positionAt(citation.start), document.positionAt(citation.end)),
    );
  }

  private async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Location | undefined> {
    if (!await this.ensureLibraryFor(document) || !this.bibliographyUri) return;
    const citation = citationKeyAtPosition(document.getText(), document.offsetAt(position));
    const paper = citation ? this.paperByKey(citation.key) : undefined;
    if (!paper) return;
    const line = Math.max(0, paper.line - 1);
    return new vscode.Location(
      this.bibliographyUri,
      new vscode.Range(line, 0, line, 0),
    );
  }

  private async prepareRename(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<{ range: vscode.Range; placeholder: string } | undefined> {
    const citation = citationKeyAtPosition(document.getText(), document.offsetAt(position));
    if (!citation || token.isCancellationRequested) return undefined;
    if (!await this.ensureLibraryFor(document) || token.isCancellationRequested) return undefined;
    const paper = this.paperByKey(citation.key);
    if (!paper) return undefined;
    return {
      range: new vscode.Range(document.positionAt(citation.start), document.positionAt(citation.end)),
      placeholder: paper.key,
    };
  }

  private async provideRenameEdits(
    document: vscode.TextDocument,
    position: vscode.Position,
    newName: string,
    token: vscode.CancellationToken,
  ): Promise<vscode.WorkspaceEdit | undefined> {
    const citation = citationKeyAtPosition(document.getText(), document.offsetAt(position));
    if (!citation || token.isCancellationRequested) return undefined;
    if (!await this.ensureLibraryFor(document) || !this.bibliographyUri || !this.currentFolder) {
      return undefined;
    }
    if (token.isCancellationRequested) return undefined;

    const paper = this.paperByKey(citation.key);
    if (!paper) return undefined;

    const bibDoc = await vscode.workspace.openTextDocument(this.bibliographyUri);
    if (token.isCancellationRequested) return undefined;
    const existingKeys = parseBibliographyLenient(bibDoc.getText()).entries.map((entry) => entry.key);
    const newKey = newName.trim();
    const validationError = validateCitationKey(newKey, paper.key, existingKeys);
    if (validationError) {
      throw new Error(validationError);
    }

    const built = await this.buildRenameWorkspaceEdit(
      paper,
      newKey,
      this.currentFolder,
      this.bibliographyUri,
      token,
    );
    if (token.isCancellationRequested) return undefined;
    if (!built) {
      throw new Error(
        `Could not locate citation key '${paper.key}' in ${this.relativeToFolder(this.bibliographyUri, this.currentFolder)}.`,
      );
    }
    return built.edit;
  }

  private async buildRenameWorkspaceEdit(
    paper: PaperRecord,
    newKey: string,
    folder: vscode.WorkspaceFolder,
    bibUri: vscode.Uri,
    token?: vscode.CancellationToken,
  ): Promise<{ edit: vscode.WorkspaceEdit; texFileCount: number; occurrenceCount: number } | undefined> {
    const bibDoc = await vscode.workspace.openTextDocument(bibUri);
    if (token?.isCancellationRequested) return undefined;

    const bibRange = findBibtexKeyRange(bibDoc.getText(), paper.key, paper.line);
    if (!bibRange) return undefined;

    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      bibDoc.uri,
      new vscode.Range(bibDoc.positionAt(bibRange.from), bibDoc.positionAt(bibRange.to)),
      newKey,
    );

    const openDocs = this.openDocumentsByUri();
    const uris = await this.collectFolderLatexUris(folder);
    if (token?.isCancellationRequested) return undefined;

    const bibUriKey = bibDoc.uri.toString();
    let texFileCount = 0;
    let occurrenceCount = 0;

    for (let start = 0; start < uris.length; start += 32) {
      if (token?.isCancellationRequested) return undefined;
      const batch = uris.slice(start, start + 32);
      const matchingUris = await Promise.all(batch.map(async (uri) => {
        if (uri.toString() === bibUriKey) return undefined;
        try {
          const text = await this.readText(uri, openDocs);
          return citationKeyRenameRanges(text, paper.key).length > 0 ? uri : undefined;
        } catch {
          return undefined;
        }
      }));

      for (const uri of matchingUris) {
        if (!uri) continue;
        if (token?.isCancellationRequested) return undefined;
        const texDoc = await vscode.workspace.openTextDocument(uri);
        const ranges = citationKeyRenameRanges(texDoc.getText(), paper.key);
        if (!ranges.length) continue;
        texFileCount += 1;
        occurrenceCount += ranges.length;
        for (const range of ranges) {
          edit.replace(
            texDoc.uri,
            new vscode.Range(texDoc.positionAt(range.start), texDoc.positionAt(range.end)),
            newKey,
          );
        }
      }
    }

    return { edit, texFileCount, occurrenceCount };
  }

  private async chooseFilter(): Promise<void> {
    const picked = await vscode.window.showQuickPick([
      { label: "All papers", value: "all" as const },
      { label: "Cited in this project", value: "cited" as const },
      { label: "Uncited", value: "uncited" as const },
    ], {
      title: "Filter Papers",
      placeHolder: "Choose which papers to show",
    });
    if (!picked) return;
    this.filter = picked.value;
    this.postState();
  }

  private async pickPaper(): Promise<PaperRecord | undefined> {
    if (!this.papers.length) {
      void vscode.window.showInformationMessage("No papers are available in the project bibliography.");
      return undefined;
    }
    const picked = await vscode.window.showQuickPick(
      this.papers.map(searchPaperItem),
      {
        title: "Search Papers",
        placeHolder: "Search by title, author, citation key, DOI or arXiv id",
        matchOnDescription: true,
        matchOnDetail: true,
      },
    );
    return picked?.paper;
  }

  private async search(): Promise<void> {
    const paper = await this.pickPaper();
    if (paper) await this.insertCitation(paper);
  }

  private async insertCitation(selected?: PaperRecord): Promise<void> {
    const paper = selected ?? await this.pickPaper();
    if (!paper) return;
    const editor = this.activeLatexEditor();
    const command = citationText(paper.key, this.defaultCiteCommand(editor?.document.uri));
    if (!editor) {
      await vscode.env.clipboard.writeText(command);
      void vscode.window.showInformationMessage(`${command} copied. Open a LaTeX editor to insert it.`);
      return;
    }
    const inserted = await editor.edit((edit) => {
      if (editor.selection.isEmpty) edit.insert(editor.selection.active, command);
      else edit.replace(editor.selection, command);
    });
    if (!inserted) void vscode.window.showErrorMessage(`Could not insert ${command}.`);
  }

  private async openEntry(selected?: PaperRecord): Promise<void> {
    const paper = selected ?? await this.pickPaper();
    if (!paper || !this.bibliographyUri) return;
    const document = await vscode.workspace.openTextDocument(this.bibliographyUri);
    const editor = await vscode.window.showTextDocument(document, { preview: true });
    const line = Math.max(0, paper.line - 1);
    const range = new vscode.Range(line, 0, line, 0);
    editor.selection = new vscode.Selection(range.start, range.start);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private async copyKey(selected?: PaperRecord): Promise<void> {
    const paper = selected ?? await this.pickPaper();
    if (!paper) return;
    await vscode.env.clipboard.writeText(paper.key);
    void vscode.window.showInformationMessage(`Copied citation key ${paper.key}.`);
  }

  private async renameKey(selected?: PaperRecord): Promise<void> {
    let paper = selected;
    if (!paper) {
      const editor = this.activeLatexEditor();
      if (editor) {
        await this.ensureLibraryFor(editor.document);
        const citation = citationKeyAtPosition(
          editor.document.getText(),
          editor.document.offsetAt(editor.selection.active),
        );
        if (citation) {
          paper = this.paperByKey(citation.key);
        }
      }
      if (!paper) {
        if (!this.bibliographyUri) {
          await this.refresh(this.currentFolder);
        }
        paper = await this.pickPaper();
      }
    }
    if (!paper) return;

    if (!this.bibliographyUri || !this.currentFolder) {
      await this.refresh(this.currentFolder);
    }
    const bibUri = this.bibliographyUri;
    const folder = this.currentFolder;
    if (!bibUri || !folder) {
      void vscode.window.showErrorMessage("Select a project bibliography before renaming a citation key.");
      return;
    }

    const bibLabel = this.relativeToFolder(bibUri, folder);
    const bibDoc = await vscode.workspace.openTextDocument(bibUri);
    const initialBibText = bibDoc.getText();
    if (!findBibtexKeyRange(initialBibText, paper.key, paper.line)) {
      void vscode.window.showErrorMessage(`Could not locate citation key '${paper.key}' in ${bibLabel}.`);
      return;
    }
    const existingKeys = parseBibliographyLenient(initialBibText).entries.map((entry) => entry.key);

    const input = await vscode.window.showInputBox({
      title: "Rename Citation Key",
      prompt: `Rename '${paper.key}' in ${bibLabel} and across workspace LaTeX files`,
      value: paper.key,
      valueSelection: [0, paper.key.length],
      ignoreFocusOut: true,
      validateInput: (value) => validateCitationKey(value, paper.key, existingKeys),
    });
    if (input === undefined) return;

    const newKey = input.trim();
    const latestKeys = parseBibliographyLenient(bibDoc.getText()).entries.map((entry) => entry.key);
    const validationError = validateCitationKey(newKey, paper.key, latestKeys);
    if (validationError) {
      void vscode.window.showErrorMessage(validationError);
      return;
    }

    const built = await this.buildRenameWorkspaceEdit(paper, newKey, folder, bibUri);
    if (!built) {
      void vscode.window.showErrorMessage(`Could not locate citation key '${paper.key}' in ${bibLabel}.`);
      return;
    }

    if (!await vscode.workspace.applyEdit(built.edit)) {
      void vscode.window.showErrorMessage(`Could not rename citation key '${paper.key}'.`);
      return;
    }

    await this.refresh(folder);
    const summary = built.occurrenceCount === 0
      ? "bibliography only"
      : `${built.occurrenceCount} reference${built.occurrenceCount === 1 ? "" : "s"} in ${built.texFileCount} file${built.texFileCount === 1 ? "" : "s"}`;
    void vscode.window.showInformationMessage(
      `Renamed citation key '${paper.key}' to '${newKey}' (${summary}).`,
    );
  }

  private async openLink(selected?: PaperRecord): Promise<void> {
    const paper = selected ?? await this.pickPaper();
    if (!paper) return;
    const target = paperLinkTarget(paper);
    if (!target) {
      void vscode.window.showInformationMessage("This paper has no DOI, arXiv id or URL.");
      return;
    }
    await vscode.env.openExternal(vscode.Uri.parse(target, true));
  }

  private resolverDeps(signal: AbortSignal): ResolverDeps {
    const contactEmail = this.currentFolder
      ? vscode.workspace.getConfiguration(CONFIG_SECTION, this.currentFolder.uri).get<string>("contactEmail")?.trim()
      : vscode.workspace.getConfiguration(CONFIG_SECTION).get<string>("contactEmail")?.trim();
    return {
      fetch: (input, init) => globalThis.fetch(input, init),
      signal,
      ...(contactEmail ? { contactEmail } : {}),
    };
  }

  private async withRequestTimeout<T>(ms: number, task: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), ms);
    try {
      return await task(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error(`Paper lookup timed out after ${Math.round(ms / 1000)} seconds.`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async addPaper(): Promise<void> {
    const input = await vscode.window.showInputBox({
      title: "Add Paper",
      prompt: "Enter a DOI, arXiv id, paper title, URL or one BibTeX entry.",
      placeHolder: "10.1038/nature14539 or arXiv:1706.03762 or Attention Is All You Need",
      ignoreFocusOut: true,
    });
    if (!input?.trim()) return;

    const latexEditor = this.activeLatexEditor();
    const latexSelection = latexEditor?.selection;
    try {
      let resolved: ResolvedReference;
      if (detectReferenceInput(input) === "title") {
        const candidates = await this.withRequestTimeout(8_000, (signal) =>
          searchTitleCandidates(input, this.resolverDeps(signal)),
        );
        if (!candidates.length) {
          void vscode.window.showInformationMessage("Crossref did not find a matching paper.");
          return;
        }
        const picked = await vscode.window.showQuickPick(candidateQuickPick(candidates), {
          title: "Choose Paper",
          placeHolder: "Select the paper to add",
          matchOnDescription: true,
          matchOnDetail: true,
        });
        if (!picked) return;
        resolved = await this.withRequestTimeout(8_000, async (signal) => ({
          ...(await resolveDoi(picked.candidate.doi, this.resolverDeps(signal))),
          kind: "title" as const,
        }));
      } else {
        resolved = await this.withRequestTimeout(8_000, (signal) =>
          resolveReference(input, this.resolverDeps(signal)),
        );
      }

      if (!this.bibliographyUri) {
        await this.refresh(this.currentFolder);
      }
      if (!this.bibliographyUri) {
        void vscode.window.showErrorMessage("Select a project bibliography before adding a paper.");
        return;
      }

      const existing = findDuplicate(this.papers, {
        ...(resolved.kind === "bibtex" ? { key: resolved.key } : {}),
        title: resolved.title,
        year: resolved.year,
        doi: resolved.doi,
        arxivId: resolved.arxivId,
      });
      if (existing) {
        const action = await vscode.window.showInformationMessage(
          `${existing.title} is already in Papers.`,
          "Insert Citation",
          "Open Bibliography Entry",
        );
        if (action === "Insert Citation") await this.insertCitation(existing);
        if (action === "Open Bibliography Entry") await this.openEntry(existing);
        return;
      }

      const key = uniqueCitationKey(resolved.key, new Set(this.papers.map((paper) => paper.key)));
      if (key !== resolved.key) {
        resolved = { ...resolved, key, bibtex: renameBibtexKey(resolved.bibtex, key) };
      }
      const confirmation = await vscode.window.showWarningMessage(
        addConfirmationText(resolved),
        { modal: true },
        "Add Paper",
      );
      if (confirmation !== "Add Paper") return;

      const document = await vscode.workspace.openTextDocument(this.bibliographyUri);
      const before = document.getText();
      const after = appendEntryText(before, resolved.bibtex);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        document.uri,
        new vscode.Range(document.positionAt(0), document.positionAt(before.length)),
        after,
      );
      if (!await vscode.workspace.applyEdit(edit)) {
        void vscode.window.showErrorMessage("The bibliography changed and the paper was not added.");
        return;
      }
      await document.save();
      await this.refresh(this.currentFolder);

      const next = await vscode.window.showInformationMessage(
        `Added ${resolved.title}.`,
        "Insert Citation",
      );
      if (next === "Insert Citation") {
        const cite = citationText(
          resolved.key,
          this.defaultCiteCommand(
            latexEditor && !latexEditor.document.isClosed ? latexEditor.document.uri : undefined,
          ),
        );
        if (latexEditor && !latexEditor.document.isClosed && latexSelection) {
          const editor = await vscode.window.showTextDocument(latexEditor.document, { preview: false });
          editor.selection = latexSelection;
          await editor.edit((builder) => {
            if (latexSelection.isEmpty) builder.insert(latexSelection.active, cite);
            else builder.replace(latexSelection, cite);
          });
        } else {
          await vscode.env.clipboard.writeText(cite);
          void vscode.window.showInformationMessage(`${cite} copied.`);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      void vscode.window.showErrorMessage(`Could not add paper: ${message}`);
    }
  }

  private async selectBibliography(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) {
      void vscode.window.showErrorMessage("Open a workspace folder first.");
      return;
    }
    const candidates: Array<{ label: string; description?: string; folder: vscode.WorkspaceFolder; uri: vscode.Uri }> = [];
    for (const folder of folders) {
      const files = await this.findFolderFiles(folder, "**/*.bib", [".bib"], 2000);
      for (const uri of files) {
        candidates.push({
          label: this.relativeToFolder(uri, folder),
          description: folders.length > 1 ? folder.name : undefined,
          folder,
          uri,
        });
      }
    }
    if (!candidates.length) {
      void vscode.window.showInformationMessage("No .bib files were found in this workspace.");
      return;
    }
    const picked = await vscode.window.showQuickPick(candidates, {
      title: "Select Bibliography",
      placeHolder: "Choose the bibliography used by Papers",
      matchOnDescription: true,
    });
    if (!picked) return;
    const relative = this.relativeToFolder(picked.uri, picked.folder);
    if (picked.folder.uri.scheme === "file") {
      try {
        await vscode.workspace.getConfiguration(CONFIG_SECTION, picked.folder.uri).update(
          "bibliographyPath",
          relative,
          vscode.ConfigurationTarget.WorkspaceFolder,
        );
      } catch {
        await this.saveBibliographyInState(picked.folder, relative);
      }
    } else {
      await this.saveBibliographyInState(picked.folder, relative);
    }
    await this.refresh(picked.folder);
  }
}
