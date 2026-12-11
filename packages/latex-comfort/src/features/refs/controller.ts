import { posix } from "node:path";
import * as vscode from "vscode";
import { dedupeLabels, extractLabels, refCompletionContext, type LabelRecord } from "./labels";

const OVERLEAF_SCHEME = "overleaf-workshop";
const CACHE_TTL_MS = 30_000;
const MAX_SCAN_DEPTH = 20;
const MAX_SCAN_FILES = 500;
const READ_BATCH_SIZE = 16;
const TEX_EXTENSIONS = [".tex", ".ltx", ".ctx"];
const EXCLUDED_DIRS = new Set([".output", ".git", "node_modules"]);

const OVERLEAF_LATEX_SELECTOR: vscode.DocumentSelector = [
  { scheme: OVERLEAF_SCHEME, language: "latex" },
  { scheme: OVERLEAF_SCHEME, language: "tex" },
  { scheme: OVERLEAF_SCHEME, language: "latex-expl3" },
  { scheme: OVERLEAF_SCHEME, pattern: "**/*.{tex,ltx,ctx}" },
];

type FolderCache = {
  files: Map<string, LabelRecord[]>;
  scannedAt: number;
};

function isTexPath(path: string): boolean {
  const lower = path.toLowerCase();
  return TEX_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

function relativePathFor(uri: vscode.Uri, folder?: vscode.WorkspaceFolder): string {
  if (folder && uri.scheme === folder.uri.scheme && uri.authority === folder.uri.authority) {
    const relative = posix.relative(folder.uri.path, uri.path);
    if (relative && !relative.startsWith("..")) return relative;
  }
  return posix.basename(uri.path) || uri.path;
}

function belongsToFolder(uri: vscode.Uri, folder: vscode.WorkspaceFolder): boolean {
  if (uri.scheme !== folder.uri.scheme || uri.authority !== folder.uri.authority) {
    return false;
  }
  const relative = posix.relative(folder.uri.path, uri.path);
  return relative === "" || (!relative.startsWith("..") && !posix.isAbsolute(relative));
}

/**
 * Lightweight `\ref` label completion fallback for remote `overleaf-workshop://` documents.
 */
export class RefFallbackController implements vscode.Disposable {
  private readonly cache = new Map<string, FolderCache>();

  start(): vscode.Disposable[] {
    return [
      this,
      vscode.languages.registerCompletionItemProvider(
        OVERLEAF_LATEX_SELECTOR,
        {
          provideCompletionItems: (document, position) => this.provideCompletionItems(document, position),
        },
        "{",
        ",",
      ),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.uri.scheme === OVERLEAF_SCHEME && isTexPath(document.uri.path)) {
          const folder = vscode.workspace.getWorkspaceFolder(document.uri);
          if (folder) {
            this.cache.delete(folder.uri.toString());
          } else {
            this.cache.clear();
          }
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.cache.clear();
      }),
    ];
  }

  dispose(): void {
    this.cache.clear();
  }

  private async provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.CompletionItem[] | undefined> {
    if (document.uri.scheme !== OVERLEAF_SCHEME) return undefined;

    const before = document.lineAt(position.line).text.slice(0, position.character);
    const context = refCompletionContext(before);
    if (!context) return undefined;

    const labels = await this.collectLabels(document);
    if (labels.length === 0) return undefined;

    const range = new vscode.Range(position.line, context.replaceFrom, position.line, position.character);
    return labels
      .filter((record) => !context.existingKeys.has(record.key))
      .map((record) => {
        const item = new vscode.CompletionItem(record.key, vscode.CompletionItemKind.Reference);
        item.detail = `${record.file}:${record.line}`;
        if (record.preview) {
          item.documentation = record.preview;
        }
        item.range = range;
        item.sortText = record.key;
        return item;
      });
  }

  private async collectLabels(document: vscode.TextDocument): Promise<LabelRecord[]> {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const merged = new Map<string, LabelRecord[]>();

    if (folder && folder.uri.scheme === OVERLEAF_SCHEME) {
      const folderFiles = await this.scanFolder(folder);
      for (const [uriKey, records] of folderFiles) {
        merged.set(uriKey, records);
      }

      for (const openDoc of vscode.workspace.textDocuments) {
        if (
          openDoc.uri.scheme === OVERLEAF_SCHEME &&
          isTexPath(openDoc.uri.path) &&
          belongsToFolder(openDoc.uri, folder)
        ) {
          merged.set(
            openDoc.uri.toString(),
            extractLabels(openDoc.getText(), relativePathFor(openDoc.uri, folder)),
          );
        }
      }
    } else {
      merged.set(
        document.uri.toString(),
        extractLabels(document.getText(), relativePathFor(document.uri)),
      );
    }

    return dedupeLabels([...merged.values()].flat());
  }

  private async scanFolder(folder: vscode.WorkspaceFolder): Promise<Map<string, LabelRecord[]>> {
    const key = folder.uri.toString();
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.scannedAt < CACHE_TTL_MS) {
      return cached.files;
    }

    const uris = await this.listTexFiles(folder.uri);
    const files = new Map<string, LabelRecord[]>();
    const decoder = new TextDecoder();

    for (let start = 0; start < uris.length; start += READ_BATCH_SIZE) {
      const batch = uris.slice(start, start + READ_BATCH_SIZE);
      await Promise.all(
        batch.map(async (uri) => {
          try {
            const bytes = await vscode.workspace.fs.readFile(uri);
            const text = decoder.decode(bytes);
            files.set(uri.toString(), extractLabels(text, relativePathFor(uri, folder)));
          } catch {
            // Ignore unreadable remote files during best-effort fallback scan.
          }
        }),
      );
    }

    this.cache.set(key, { files, scannedAt: Date.now() });
    return files;
  }

  private async listTexFiles(rootUri: vscode.Uri): Promise<vscode.Uri[]> {
    const results: vscode.Uri[] = [];
    const queue: Array<{ uri: vscode.Uri; depth: number }> = [{ uri: rootUri, depth: 0 }];

    while (queue.length > 0 && results.length < MAX_SCAN_FILES) {
      const next = queue.shift()!;
      let entries: [string, vscode.FileType][];
      try {
        entries = await vscode.workspace.fs.readDirectory(next.uri);
      } catch {
        continue;
      }

      for (const [name, type] of entries) {
        if (results.length >= MAX_SCAN_FILES) break;
        const isSymlink = (type & vscode.FileType.SymbolicLink) !== 0;
        const isDir = (type & vscode.FileType.Directory) !== 0;
        const isFile = (type & vscode.FileType.File) !== 0;

        if (isDir && !isSymlink) {
          if (!EXCLUDED_DIRS.has(name) && next.depth < MAX_SCAN_DEPTH) {
            queue.push({ uri: vscode.Uri.joinPath(next.uri, name), depth: next.depth + 1 });
          }
          continue;
        }

        if ((isFile || (!isDir && !isSymlink)) && isTexPath(name)) {
          results.push(vscode.Uri.joinPath(next.uri, name));
        }
      }
    }

    return results;
  }
}
