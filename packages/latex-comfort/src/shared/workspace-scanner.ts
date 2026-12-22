import { posix } from "node:path";

export const DEFAULT_EXCLUDED_DIRS: ReadonlySet<string> = new Set([
  "node_modules",
  ".git",
  ".vscode",
  ".output",
]);

export const DEFAULT_MAX_DEPTH = 20;
export const DEFAULT_MAX_RESULTS = 5000;
export const DEFAULT_READ_BATCH_SIZE = 24;

export const FILE_TYPE = {
  Unknown: 0,
  File: 1,
  Directory: 2,
  SymbolicLink: 64,
} as const;

export type FileTypeFlags = {
  readonly Unknown: number;
  readonly File: number;
  readonly Directory: number;
  readonly SymbolicLink: number;
};

export type UriLike = {
  readonly scheme: string;
  readonly authority: string;
  readonly path: string;
  toString(): string;
};

export type WorkspaceFolderLike<TUri extends UriLike = UriLike> = {
  readonly uri: TUri;
};

export type OpenTextDocumentLike<TUri extends UriLike = UriLike> = {
  readonly uri: TUri;
  getText(): string;
};

export type ListFolderFs<TUri extends UriLike = UriLike> = {
  findFiles?(
    folder: WorkspaceFolderLike<TUri>,
    include: string,
    exclude: string | undefined,
    maxResults: number | undefined,
  ): PromiseLike<readonly TUri[]>;
  readDirectory(uri: TUri): PromiseLike<readonly [string, number][]>;
  joinPath(base: TUri, ...pathSegments: string[]): TUri;
  readonly fileTypes?: FileTypeFlags;
};

export type ReadFilesFs<TUri extends UriLike = UriLike> = {
  readFile(uri: TUri): PromiseLike<Uint8Array>;
  readonly openDocuments?: readonly OpenTextDocumentLike<TUri>[];
};

export type WorkspaceScannerFs<TUri extends UriLike = UriLike> =
  ListFolderFs<TUri> & ReadFilesFs<TUri>;

export type ListFolderFilesOptions = {
  /** Case-insensitive file extensions with leading dot (e.g. `[".tex", ".ltx"]`). When omitted, returns all files. */
  readonly extensions?: readonly string[];
  /** Directory names excluded from scanning. Defaults to `DEFAULT_EXCLUDED_DIRS`. */
  readonly excludedDirs?: ReadonlySet<string>;
  /** Maximum traversal depth for virtual workspaces. Defaults to 20. */
  readonly maxDepth?: number;
  /** Maximum number of file URIs returned. Defaults to 5000. */
  readonly maxResults?: number;
};

export type ListFolderFilesResult<TUri extends UriLike = UriLike> = {
  readonly uris: TUri[];
  readonly unreadableRoot: boolean;
  readonly truncated: boolean;
};

export type ReadFilesWithOverlayOptions = {
  /** Case-insensitive extensions filter applied to overlaid open documents and listed URIs. */
  readonly extensions?: readonly string[];
  /** Directory names excluded when overlaying open documents not present in `uris`. */
  readonly excludedDirs?: ReadonlySet<string>;
  /** Bounded concurrent `readFile` batch size. Defaults to 24. */
  readonly batchSize?: number;
};

export type ScannedFile<TUri extends UriLike = UriLike> = {
  readonly uri: TUri;
  readonly relativePath: string;
  readonly content: string;
};

function normalizeUriPath(rawPath: string): string {
  const slashed = rawPath.replace(/\\/g, "/");
  return posix.normalize(slashed.startsWith("/") ? slashed : `/${slashed}`);
}

function isWithinFolderRelative(relative: string): boolean {
  return (
    relative === ""
    || (relative !== ".." && !relative.startsWith("../") && !posix.isAbsolute(relative))
  );
}

/**
 * Returns the normalized POSIX path of `uri` relative to `folder` when `scheme` and `authority`
 * match and `uri` stays inside `folder` (safe against sibling prefix traps like `/proj` vs `/proj2`).
 * Returns `""` when `uri` is the folder root itself, or `undefined` when outside `folder`.
 */
export function relativeToFolder(
  uri: UriLike,
  folder: WorkspaceFolderLike,
): string | undefined {
  if (uri.scheme !== folder.uri.scheme || uri.authority !== folder.uri.authority) {
    return undefined;
  }
  const relative = posix.relative(normalizeUriPath(folder.uri.path), normalizeUriPath(uri.path));
  return isWithinFolderRelative(relative) ? relative : undefined;
}

/**
 * Returns `true` only when `uri` has the same `scheme` and `authority` as `folder`
 * and its relative path stays within `folder`.
 */
export function belongsToFolder(uri: UriLike, folder: WorkspaceFolderLike): boolean {
  return relativeToFolder(uri, folder) !== undefined;
}

/**
 * Safely resolves a folder-relative path into a URI strictly inside `folder`,
 * rejecting `..` traversal segments, absolute paths, drive-letter prefixes, null bytes,
 * and paths resolving outside (or equal to) `folder`.
 */
export function resolveFolderFileUri<TUri extends UriLike>(
  folder: WorkspaceFolderLike<TUri>,
  relativePath: string,
  joinPath: (base: TUri, ...pathSegments: string[]) => TUri,
): TUri | undefined {
  const trimmed = relativePath.trim();
  if (!trimmed || trimmed.includes("\0")) return undefined;

  const slashed = trimmed.replace(/\\/g, "/");
  if (posix.isAbsolute(slashed) || /^[A-Za-z]:/.test(slashed)) return undefined;

  const rawSegments = slashed.split("/").filter((segment) => segment.length > 0);
  if (rawSegments.length === 0) return undefined;
  if (rawSegments.some((segment) => segment === "..")) return undefined;

  const segments = rawSegments.filter((segment) => segment !== ".");
  if (segments.length === 0) return undefined;

  const candidate = joinPath(folder.uri, ...segments);
  const resolved = relativeToFolder(candidate, folder);
  if (!resolved) return undefined;
  return candidate;
}

function normalizeExtensions(extensions?: readonly string[]): readonly string[] | undefined {
  if (extensions === undefined) return undefined;
  return extensions.map((ext) => {
    const lower = ext.toLowerCase();
    return lower.startsWith(".") ? lower : `.${lower}`;
  });
}

function matchesExtensions(nameOrPath: string, extensions?: readonly string[]): boolean {
  if (extensions === undefined) return true;
  if (extensions.length === 0) return false;
  const lower = nameOrPath.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext));
}

function buildIncludeGlob(extensions?: readonly string[]): string {
  if (extensions === undefined) return "**/*";
  const suffixes = extensions.map((ext) => ext.replace(/^\./, ""));
  if (suffixes.length === 1) {
    return `**/*.${suffixes[0]}`;
  }
  return `**/*.{${suffixes.join(",")}}`;
}

function buildExcludeGlob(excludedDirs: ReadonlySet<string>): string | undefined {
  if (excludedDirs.size === 0) return undefined;
  const dirs = [...excludedDirs];
  if (dirs.length === 1) {
    return `**/${dirs[0]}/**`;
  }
  return `**/{${dirs.join(",")}}/**`;
}

function hasExcludedDirSegment(relativePath: string, excludedDirs: ReadonlySet<string>): boolean {
  if (excludedDirs.size === 0) return false;
  const segments = relativePath.split("/");
  // Only directory segments (all except final filename) are checked against excludedDirs.
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (segment !== undefined && excludedDirs.has(segment)) {
      return true;
    }
  }
  return false;
}

export async function listFolderFilesCore<TUri extends UriLike>(
  folder: WorkspaceFolderLike<TUri>,
  options: ListFolderFilesOptions = {},
  fs: ListFolderFs<TUri>,
): Promise<ListFolderFilesResult<TUri>> {
  const extensions = normalizeExtensions(options.extensions);
  const excludedDirs = options.excludedDirs ?? DEFAULT_EXCLUDED_DIRS;
  const maxDepth = Math.max(0, options.maxDepth ?? DEFAULT_MAX_DEPTH);
  const maxResults = options.maxResults ?? DEFAULT_MAX_RESULTS;

  if (maxResults <= 0 || (extensions !== undefined && extensions.length === 0)) {
    return { uris: [], unreadableRoot: false, truncated: false };
  }

  if (folder.uri.scheme === "file" && fs.findFiles) {
    const include = buildIncludeGlob(extensions);
    const exclude = buildExcludeGlob(excludedDirs);
    const limit = Number.isFinite(maxResults) ? maxResults + 1 : undefined;
    try {
      const found = await fs.findFiles(folder, include, exclude, limit);
      const truncated = found.length > maxResults;
      const uris = truncated ? found.slice(0, maxResults) : [...found];
      return { uris, unreadableRoot: false, truncated };
    } catch {
      return { uris: [], unreadableRoot: true, truncated: false };
    }
  }

  const fileTypes = fs.fileTypes ?? FILE_TYPE;
  const results: TUri[] = [];
  const queue: Array<{ uri: TUri; depth: number }> = [{ uri: folder.uri, depth: 0 }];
  let unreadableRoot = false;
  let truncated = false;

  while (queue.length > 0) {
    if (results.length >= maxResults) {
      truncated = true;
      break;
    }

    const next = queue.shift()!;
    let entries: readonly [string, number][];
    try {
      entries = await fs.readDirectory(next.uri);
    } catch {
      if (next.depth === 0) {
        unreadableRoot = true;
      }
      continue;
    }

    for (const [name, type] of entries) {
      const isSymlink = (type & fileTypes.SymbolicLink) !== 0;
      if (isSymlink) continue;

      const isDir = (type & fileTypes.Directory) !== 0;
      const isFile = (type & fileTypes.File) !== 0;

      if (isDir) {
        if (!excludedDirs.has(name)) {
          if (next.depth < maxDepth) {
            queue.push({ uri: fs.joinPath(next.uri, name), depth: next.depth + 1 });
          } else {
            truncated = true;
          }
        }
        continue;
      }

      if (isFile || !isDir) {
        if (matchesExtensions(name, extensions)) {
          if (results.length >= maxResults) {
            truncated = true;
            break;
          }
          results.push(fs.joinPath(next.uri, name));
        }
      }
    }

    if (truncated && results.length >= maxResults) {
      break;
    }
  }

  return { uris: results, unreadableRoot, truncated };
}

export async function readFilesWithOverlayCore<TUri extends UriLike>(
  folder: WorkspaceFolderLike<TUri>,
  uris: readonly TUri[],
  options: ReadFilesWithOverlayOptions = {},
  fs: ReadFilesFs<TUri>,
): Promise<ScannedFile<TUri>[]> {
  const extensions = normalizeExtensions(options.extensions);
  const excludedDirs = options.excludedDirs ?? DEFAULT_EXCLUDED_DIRS;
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? DEFAULT_READ_BATCH_SIZE));

  const openDocsByUri = new Map<string, { uri: TUri; relativePath: string; content: string }>();
  for (const doc of fs.openDocuments ?? []) {
    const rel = relativeToFolder(doc.uri, folder);
    if (!rel) continue;
    openDocsByUri.set(doc.uri.toString(), {
      uri: doc.uri,
      relativePath: rel,
      content: doc.getText(),
    });
  }

  const orderedKeys: string[] = [];
  const seenKeys = new Set<string>();
  const resolvedByKey = new Map<string, ScannedFile<TUri>>();
  const toRead: Array<{ key: string; uri: TUri; relativePath: string }> = [];

  for (const uri of uris) {
    const key = uri.toString();
    if (seenKeys.has(key)) continue;

    const rel = relativeToFolder(uri, folder);
    if (!rel || !matchesExtensions(rel, extensions)) continue;

    seenKeys.add(key);
    orderedKeys.push(key);

    const openDoc = openDocsByUri.get(key);
    if (openDoc) {
      resolvedByKey.set(key, openDoc);
    } else {
      toRead.push({ key, uri, relativePath: rel });
    }
  }

  // Also overlay open documents inside the folder that were not yet present in `uris`
  // (e.g., newly created unsaved buffers or when virtual root enumeration was incomplete).
  for (const [key, openDoc] of openDocsByUri) {
    if (seenKeys.has(key)) continue;
    if (hasExcludedDirSegment(openDoc.relativePath, excludedDirs)) continue;
    if (!matchesExtensions(openDoc.relativePath, extensions)) continue;
    seenKeys.add(key);
    orderedKeys.push(key);
    resolvedByKey.set(key, openDoc);
  }

  if (toRead.length > 0) {
    const decoder = new TextDecoder();
    for (let start = 0; start < toRead.length; start += batchSize) {
      const batch = toRead.slice(start, start + batchSize);
      await Promise.all(
        batch.map(async (item) => {
          try {
            const bytes = await fs.readFile(item.uri);
            resolvedByKey.set(item.key, {
              uri: item.uri,
              relativePath: item.relativePath,
              content: decoder.decode(bytes),
            });
          } catch {
            // Skip individual unreadable files without aborting the workspace scan.
          }
        }),
      );
    }
  }

  const files: ScannedFile<TUri>[] = [];
  for (const key of orderedKeys) {
    const file = resolvedByKey.get(key);
    if (file) files.push(file);
  }
  return files;
}
