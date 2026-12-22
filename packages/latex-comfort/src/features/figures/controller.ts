import { posix } from "node:path";
import * as vscode from "vscode";
import {
  buildFigureSnippet,
  extensionForMime,
  nextFigureFileName,
  resolveFiguresDirectory,
  slugifyFigureName,
} from "./paste";

const CONFIG_SECTION = "latexComfort.figures";
const LATEX_SELECTOR: vscode.DocumentSelector = [
  { language: "latex" },
  { language: "tex" },
  { language: "latex-expl3" },
];
const PASTE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
  "image/*",
  "files",
];
const FIGURE_KIND = vscode.DocumentDropOrPasteEditKind.Empty.append("latexComfort", "figure");

type ImageTransfer = {
  file: vscode.DataTransferFile;
  extension: string;
};

function firstImageTransfer(dataTransfer: vscode.DataTransfer): ImageTransfer | undefined {
  for (const [mimeType, item] of dataTransfer) {
    const file = item.asFile();
    if (!file) continue;
    const extension = extensionForMime(mimeType, file.name);
    if (extension) return { file, extension };
  }
  return undefined;
}

async function existingFileNames(directory: vscode.Uri): Promise<Set<string>> {
  try {
    const entries = await vscode.workspace.fs.readDirectory(directory);
    return new Set(entries.map(([name]) => name));
  } catch {
    return new Set();
  }
}

async function prepareFigureEdit(
  document: vscode.TextDocument,
  dataTransfer: vscode.DataTransfer,
): Promise<{ snippet: vscode.SnippetString; additionalEdit: vscode.WorkspaceEdit } | undefined> {
  if (document.uri.scheme === "untitled") return undefined;
  const transfer = firstImageTransfer(dataTransfer);
  if (!transfer) return undefined;

  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  const config = vscode.workspace.getConfiguration(CONFIG_SECTION, document.uri);
  const cleanDir = resolveFiguresDirectory(config.get<string>("directory"));
  if (!cleanDir) {
    void vscode.window.showWarningMessage(
      'Invalid "latexComfort.figures.directory" setting: use a workspace-relative path without ".." segments.',
    );
    return undefined;
  }
  const width = (config.get<string>("width") ?? "0.8\\linewidth").trim() || "0.8\\linewidth";

  const baseUri = folder
    ? folder.uri
    : vscode.Uri.joinPath(document.uri, "..");
  const targetDirUri = cleanDir !== "."
    ? vscode.Uri.joinPath(baseUri, ...cleanDir.split("/"))
    : baseUri;

  const existing = await existingFileNames(targetDirUri);
  const fileName = nextFigureFileName(existing, transfer.file.name, transfer.extension);
  const targetUri = vscode.Uri.joinPath(targetDirUri, fileName);
  const bytes = await transfer.file.data();

  const docDir = posix.dirname(document.uri.path);
  const relativeFromDoc = posix.relative(docDir, targetUri.path);
  const relativePath = folder
    ? posix.relative(folder.uri.path, targetUri.path)
    : relativeFromDoc;

  const additionalEdit = new vscode.WorkspaceEdit();
  additionalEdit.createFile(targetUri, { contents: bytes, ignoreIfExists: false });

  const snippet = new vscode.SnippetString(
    buildFigureSnippet({
      relativePath,
      labelSlug: slugifyFigureName(fileName),
      width,
    }),
  );
  return { snippet, additionalEdit };
}

export class FigurePasteController implements
  vscode.DocumentPasteEditProvider,
  vscode.DocumentDropEditProvider {
  start(): vscode.Disposable[] {
    return [
      vscode.languages.registerDocumentPasteEditProvider(LATEX_SELECTOR, this, {
        providedPasteEditKinds: [FIGURE_KIND],
        pasteMimeTypes: PASTE_MIME_TYPES,
      }),
      vscode.languages.registerDocumentDropEditProvider(LATEX_SELECTOR, this, {
        dropMimeTypes: ["image/*", "files"],
      }),
    ];
  }

  async provideDocumentPasteEdits(
    document: vscode.TextDocument,
    _ranges: readonly vscode.Range[],
    dataTransfer: vscode.DataTransfer,
    _context: vscode.DocumentPasteEditContext,
    token: vscode.CancellationToken,
  ): Promise<vscode.DocumentPasteEdit[] | undefined> {
    if (token.isCancellationRequested) return undefined;
    const prepared = await prepareFigureEdit(document, dataTransfer);
    if (!prepared || token.isCancellationRequested) return undefined;
    const edit = new vscode.DocumentPasteEdit(
      prepared.snippet,
      "Save image & insert LaTeX figure",
      FIGURE_KIND,
    );
    edit.additionalEdit = prepared.additionalEdit;
    return [edit];
  }

  async provideDocumentDropEdits(
    document: vscode.TextDocument,
    _position: vscode.Position,
    dataTransfer: vscode.DataTransfer,
    token: vscode.CancellationToken,
  ): Promise<vscode.DocumentDropEdit | undefined> {
    if (token.isCancellationRequested) return undefined;
    const prepared = await prepareFigureEdit(document, dataTransfer);
    if (!prepared || token.isCancellationRequested) return undefined;
    const edit = new vscode.DocumentDropEdit(prepared.snippet);
    edit.title = "Save image & insert LaTeX figure";
    edit.additionalEdit = prepared.additionalEdit;
    return edit;
  }
}
