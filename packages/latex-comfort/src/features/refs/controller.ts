import { posix } from "node:path";
import * as vscode from "vscode";
import {
  EXTENDED_TEX_EXTENSIONS,
  isLatexPath,
  latexSelectorForScheme,
} from "../../shared/latex-document";
import {
  belongsToFolder,
  readFolderFiles,
  relativeToFolder,
} from "../../shared/workspace-files";
import { dedupeLabels, extractLabels, refCompletionContext, type LabelRecord } from "./labels";

const OVERLEAF_SCHEME = "overleaf-workshop";
const CACHE_TTL_MS = 30_000;
const MAX_SCAN_DEPTH = 20;
const MAX_SCAN_FILES = 500;
const READ_BATCH_SIZE = 16;

const OVERLEAF_LATEX_SELECTOR = latexSelectorForScheme(OVERLEAF_SCHEME, "**/*.{tex,ltx,ctx}");

type FolderCache = {
  files: Map<string, LabelRecord[]>;
  scannedAt: number;
};

function labelFilePath(uri: vscode.Uri, folder?: vscode.WorkspaceFolder): string {
  return (folder ? relativeToFolder(uri, folder) : undefined) || posix.basename(uri.path) || uri.path;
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
        if (
          document.uri.scheme === OVERLEAF_SCHEME &&
          isLatexPath(document.uri.path, EXTENDED_TEX_EXTENSIONS)
        ) {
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
          isLatexPath(openDoc.uri.path, EXTENDED_TEX_EXTENSIONS) &&
          belongsToFolder(openDoc.uri, folder)
        ) {
          merged.set(
            openDoc.uri.toString(),
            extractLabels(openDoc.getText(), labelFilePath(openDoc.uri, folder)),
          );
        }
      }
    } else {
      merged.set(
        document.uri.toString(),
        extractLabels(document.getText(), labelFilePath(document.uri)),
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

    const { files: scanned } = await readFolderFiles(folder, {
      extensions: EXTENDED_TEX_EXTENSIONS,
      maxDepth: MAX_SCAN_DEPTH,
      maxResults: MAX_SCAN_FILES,
      batchSize: READ_BATCH_SIZE,
    });
    const files = new Map<string, LabelRecord[]>();
    for (const file of scanned) {
      files.set(file.uri.toString(), extractLabels(file.content, file.relativePath));
    }

    this.cache.set(key, { files, scannedAt: Date.now() });
    return files;
  }
}
