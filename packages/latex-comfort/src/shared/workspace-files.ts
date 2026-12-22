import * as vscode from "vscode";
import {
  belongsToFolder,
  DEFAULT_EXCLUDED_DIRS,
  listFolderFilesCore,
  readFilesWithOverlayCore,
  relativeToFolder,
  resolveFolderFileUri,
  type ListFolderFilesOptions,
  type ListFolderFilesResult,
  type ReadFilesWithOverlayOptions,
  type ScannedFile,
  type WorkspaceScannerFs,
} from "./workspace-scanner";

export {
  belongsToFolder,
  DEFAULT_EXCLUDED_DIRS,
  relativeToFolder,
  type ListFolderFilesOptions,
  type ListFolderFilesResult,
  type ReadFilesWithOverlayOptions,
  type ScannedFile,
};

const utf8Decoder = new TextDecoder();

const vscodeScannerFs: WorkspaceScannerFs<vscode.Uri> = {
  findFiles: (folder, include, exclude, maxResults) =>
    vscode.workspace.findFiles(
      new vscode.RelativePattern(folder as vscode.WorkspaceFolder, include),
      exclude,
      maxResults,
    ),
  readDirectory: (uri) => vscode.workspace.fs.readDirectory(uri),
  readFile: (uri) => vscode.workspace.fs.readFile(uri),
  joinPath: (base, ...pathSegments) => vscode.Uri.joinPath(base, ...pathSegments),
  fileTypes: vscode.FileType,
  get openDocuments() {
    return vscode.workspace.textDocuments;
  },
};

export type ReadFolderFilesOptions = ListFolderFilesOptions & ReadFilesWithOverlayOptions;

export type ReadFolderFilesResult = {
  readonly files: ScannedFile<vscode.Uri>[];
  readonly uris: vscode.Uri[];
  readonly unreadableRoot: boolean;
  readonly truncated: boolean;
};

export function listFolderFiles(
  folder: vscode.WorkspaceFolder,
  options?: ListFolderFilesOptions,
): Promise<ListFolderFilesResult<vscode.Uri>> {
  return listFolderFilesCore(folder, options, vscodeScannerFs);
}

export function readFilesWithOverlay(
  folder: vscode.WorkspaceFolder,
  uris: readonly vscode.Uri[],
  options?: ReadFilesWithOverlayOptions,
): Promise<ScannedFile<vscode.Uri>[]> {
  return readFilesWithOverlayCore(folder, uris, options, vscodeScannerFs);
}

export async function readFolderFiles(
  folder: vscode.WorkspaceFolder,
  options?: ReadFolderFilesOptions,
): Promise<ReadFolderFilesResult> {
  const listing = await listFolderFiles(folder, options);
  const files = await readFilesWithOverlay(folder, listing.uris, options);
  return {
    files,
    uris: listing.uris,
    unreadableRoot: listing.unreadableRoot,
    truncated: listing.truncated,
  };
}

export async function readWorkspaceText(uri: vscode.Uri): Promise<string> {
  const target = uri.toString();
  const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.toString() === target);
  if (openDoc) {
    return openDoc.getText();
  }
  const bytes = await vscode.workspace.fs.readFile(uri);
  return utf8Decoder.decode(bytes);
}

export function resolveFolderUri(
  folder: vscode.WorkspaceFolder,
  relativePath: string,
): vscode.Uri | undefined {
  return resolveFolderFileUri(folder, relativePath, vscode.Uri.joinPath);
}
