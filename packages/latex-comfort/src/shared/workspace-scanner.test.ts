import { posix } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  belongsToFolder,
  DEFAULT_EXCLUDED_DIRS,
  FILE_TYPE,
  listFolderFilesCore,
  readFilesWithOverlayCore,
  relativeToFolder,
  resolveFolderFileUri,
  type ListFolderFs,
  type OpenTextDocumentLike,
  type ReadFilesFs,
  type UriLike,
  type WorkspaceFolderLike,
} from "./workspace-scanner";

function makeUri(scheme: string, authority: string, path: string): UriLike {
  const normalized = path === "" ? "" : path.startsWith("/") ? path : `/${path}`;
  return {
    scheme,
    authority,
    path: normalized,
    toString() {
      return `${scheme}://${authority}${normalized}`;
    },
  };
}

function fileUri(path: string): UriLike {
  return makeUri("file", "", path);
}

function overleafUri(projectId: string, path: string): UriLike {
  return makeUri("overleaf-workshop", projectId, path);
}

function joinMockUri(base: UriLike, ...segments: string[]): UriLike {
  const basePath = base.path || "/";
  const joined = posix.normalize(posix.join(basePath, ...segments));
  return makeUri(base.scheme, base.authority, joined);
}

function makeFolder(uri: UriLike): WorkspaceFolderLike<UriLike> {
  return { uri };
}

function encodeUtf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

describe("relativeToFolder and belongsToFolder", () => {
  it("computes POSIX relative paths for files inside local and virtual folders", () => {
    const localFolder = makeFolder(fileUri("/workspace/proj"));
    expect(relativeToFolder(fileUri("/workspace/proj/main.tex"), localFolder)).toBe("main.tex");
    expect(relativeToFolder(fileUri("/workspace/proj/chapters/intro.tex"), localFolder)).toBe(
      "chapters/intro.tex",
    );
    expect(relativeToFolder(fileUri("/workspace/proj"), localFolder)).toBe("");
    expect(belongsToFolder(fileUri("/workspace/proj"), localFolder)).toBe(true);
    expect(belongsToFolder(fileUri("/workspace/proj/main.tex"), localFolder)).toBe(true);

    const trailingSlashFolder = makeFolder(fileUri("/workspace/proj/"));
    expect(relativeToFolder(fileUri("/workspace/proj/a/b.tex"), trailingSlashFolder)).toBe(
      "a/b.tex",
    );

    const virtualRootFolder = makeFolder(overleafUri("proj-1", "/"));
    expect(relativeToFolder(overleafUri("proj-1", "/main.tex"), virtualRootFolder)).toBe(
      "main.tex",
    );
    expect(belongsToFolder(overleafUri("proj-1", "/sections/s1.tex"), virtualRootFolder)).toBe(
      true,
    );

    // Virtual root URI with empty path "" must still resolve relative to "/" regardless of cwd.
    const emptyPathVirtualFolder = makeFolder(overleafUri("proj-1", ""));
    expect(relativeToFolder(overleafUri("proj-1", "/main.tex"), emptyPathVirtualFolder)).toBe(
      "main.tex",
    );
    expect(belongsToFolder(overleafUri("proj-1", "/main.tex"), emptyPathVirtualFolder)).toBe(true);
  });

  it("defends against sibling prefix traps, parent escapes, and scheme/authority mismatches", () => {
    const folder = makeFolder(fileUri("/workspace/proj"));

    // Sibling prefix trap: /workspace/proj2 starts with /workspace/proj as a string!
    expect(relativeToFolder(fileUri("/workspace/proj2/main.tex"), folder)).toBeUndefined();
    expect(belongsToFolder(fileUri("/workspace/proj2/main.tex"), folder)).toBe(false);

    // Parent & traversal escapes
    expect(relativeToFolder(fileUri("/workspace/other.tex"), folder)).toBeUndefined();
    expect(belongsToFolder(fileUri("/workspace/proj/sub/../../secret.tex"), folder)).toBe(false);

    // Scheme and authority isolation
    expect(belongsToFolder(overleafUri("proj-1", "/workspace/proj/main.tex"), folder)).toBe(false);
    const overleafA = makeFolder(overleafUri("proj-a", "/"));
    expect(belongsToFolder(overleafUri("proj-b", "/main.tex"), overleafA)).toBe(false);
    expect(relativeToFolder(overleafUri("proj-b", "/main.tex"), overleafA)).toBeUndefined();
  });

  it("allows legitimate filenames and directories beginning with double dots", () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    expect(relativeToFolder(fileUri("/workspace/proj/..notes.tex"), folder)).toBe("..notes.tex");
    expect(belongsToFolder(fileUri("/workspace/proj/..notes.tex"), folder)).toBe(true);
    expect(relativeToFolder(fileUri("/workspace/proj/..drafts/main.tex"), folder)).toBe(
      "..drafts/main.tex",
    );
    expect(belongsToFolder(fileUri("/workspace/proj/..drafts/main.tex"), folder)).toBe(true);
  });

  it("handles Windows-style drive paths inside VS Code URIs", () => {
    const folder = makeFolder(fileUri("/c:/Users/alice/paper"));
    expect(relativeToFolder(fileUri("/c:/Users/alice/paper/sec/a.tex"), folder)).toBe("sec/a.tex");
    expect(belongsToFolder(fileUri("/c:/Users/alice/paper2/a.tex"), folder)).toBe(false);
    expect(belongsToFolder(fileUri("/d:/Users/alice/paper/a.tex"), folder)).toBe(false);
  });
});

describe("resolveFolderFileUri", () => {
  const folder = makeFolder(fileUri("/workspace/proj"));

  it("resolves valid relative paths inside local and virtual folders", () => {
    expect(resolveFolderFileUri(folder, "main.tex", joinMockUri)?.path).toBe(
      "/workspace/proj/main.tex",
    );
    expect(resolveFolderFileUri(folder, "chapters/intro.tex", joinMockUri)?.path).toBe(
      "/workspace/proj/chapters/intro.tex",
    );
    expect(resolveFolderFileUri(folder, "./chapters/intro.tex", joinMockUri)?.path).toBe(
      "/workspace/proj/chapters/intro.tex",
    );
    expect(resolveFolderFileUri(folder, "..notes.tex", joinMockUri)?.path).toBe(
      "/workspace/proj/..notes.tex",
    );

    const virtualFolder = makeFolder(overleafUri("proj-1", "/"));
    expect(resolveFolderFileUri(virtualFolder, "sections/one.tex", joinMockUri)?.toString()).toBe(
      "overleaf-workshop://proj-1/sections/one.tex",
    );
  });

  it("rejects .. traversal, backslashes, absolute paths, drive letters, root, and null bytes", () => {
    const badInputs = [
      "../secret.tex",
      "../proj2/main.tex",
      "chapters/../../etc/passwd",
      "chapters/../main.tex",
      "..\\secret.tex",
      "chapters\\..\\..\\etc\\passwd",
      "/etc/passwd",
      "\\etc\\passwd",
      "C:/Windows/win.ini",
      "c:\\secret.tex",
      "",
      "   ",
      ".",
      "./",
      "/",
      "main.tex\0.png",
    ];

    for (const bad of badInputs) {
      expect(resolveFolderFileUri(folder, bad, joinMockUri), `expected rejection for ${JSON.stringify(bad)}`).toBeUndefined();
    }
  });
});

describe("listFolderFilesCore (file:// workspaces)", () => {
  it("delegates to findFiles with constructed include and exclude globs", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const mainTex = fileUri("/workspace/proj/main.tex");
    const plotPng = fileUri("/workspace/proj/figures/plot.png");
    const findFiles = vi.fn(async () => [mainTex, plotPng]);
    const readDirectory = vi.fn(async () => []);
    const fs: ListFolderFs<UriLike> = {
      findFiles,
      readDirectory,
      joinPath: joinMockUri,
    };

    const allResult = await listFolderFilesCore(folder, {}, fs);
    expect(readDirectory).not.toHaveBeenCalled();
    expect(findFiles).toHaveBeenCalledWith(
      folder,
      "**/*",
      "**/{node_modules,.git,.vscode,.output}/**",
      5001,
    );
    expect(allResult).toEqual({
      uris: [mainTex, plotPng],
      unreadableRoot: false,
      truncated: false,
    });
  });

  it("builds single-extension and multi-extension globs and handles custom excludedDirs", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const findFiles = vi.fn(async () => []);
    const fs: ListFolderFs<UriLike> = {
      findFiles,
      readDirectory: vi.fn(async () => []),
      joinPath: joinMockUri,
    };

    await listFolderFilesCore(
      folder,
      { extensions: [".bib"], excludedDirs: new Set(["build"]), maxResults: 100 },
      fs,
    );
    expect(findFiles).toHaveBeenLastCalledWith(folder, "**/*.bib", "**/build/**", 101);

    await listFolderFilesCore(
      folder,
      { extensions: [".tex", ".ltx"], excludedDirs: new Set(), maxResults: 50 },
      fs,
    );
    expect(findFiles).toHaveBeenLastCalledWith(folder, "**/*.{tex,ltx}", undefined, 51);
  });

  it("detects exact truncation and root errors from findFiles", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));

    const exactFs: ListFolderFs<UriLike> = {
      findFiles: async () => [fileUri("/workspace/proj/a.tex"), fileUri("/workspace/proj/b.tex")],
      readDirectory: async () => [],
      joinPath: joinMockUri,
    };
    const exact = await listFolderFilesCore(folder, { maxResults: 2 }, exactFs);
    expect(exact.uris).toHaveLength(2);
    expect(exact.truncated).toBe(false);

    const overflowFs: ListFolderFs<UriLike> = {
      findFiles: async () => [
        fileUri("/workspace/proj/a.tex"),
        fileUri("/workspace/proj/b.tex"),
        fileUri("/workspace/proj/c.tex"),
      ],
      readDirectory: async () => [],
      joinPath: joinMockUri,
    };
    const overflow = await listFolderFilesCore(folder, { maxResults: 2 }, overflowFs);
    expect(overflow.uris.map((u) => u.path)).toEqual([
      "/workspace/proj/a.tex",
      "/workspace/proj/b.tex",
    ]);
    expect(overflow.truncated).toBe(true);

    const failingFs: ListFolderFs<UriLike> = {
      findFiles: async () => {
        throw new Error("fs unavailable");
      },
      readDirectory: async () => [],
      joinPath: joinMockUri,
    };
    expect(await listFolderFilesCore(folder, {}, failingFs)).toEqual({
      uris: [],
      unreadableRoot: true,
      truncated: false,
    });
  });

  it("short-circuits when extensions is empty or maxResults <= 0", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const findFiles = vi.fn(async () => []);
    const readDirectory = vi.fn(async () => []);
    const fs: ListFolderFs<UriLike> = { findFiles, readDirectory, joinPath: joinMockUri };

    expect(await listFolderFilesCore(folder, { extensions: [] }, fs)).toEqual({
      uris: [],
      unreadableRoot: false,
      truncated: false,
    });
    expect(await listFolderFilesCore(folder, { maxResults: 0 }, fs)).toEqual({
      uris: [],
      unreadableRoot: false,
      truncated: false,
    });
    expect(findFiles).not.toHaveBeenCalled();
    expect(readDirectory).not.toHaveBeenCalled();
  });
});

describe("listFolderFilesCore (virtual workspaces BFS)", () => {
  function makeVirtualFs(
    tree: Record<string, readonly [string, number][]>,
    failingDirs: ReadonlySet<string> = new Set(),
  ): { fs: ListFolderFs<UriLike>; visited: string[]; findFiles: ReturnType<typeof vi.fn> } {
    const visited: string[] = [];
    const findFiles = vi.fn(async () => []);
    const fs: ListFolderFs<UriLike> = {
      findFiles,
      readDirectory: async (uri) => {
        const key = uri.path || "/";
        visited.push(key);
        if (failingDirs.has(key)) {
          throw new Error(`Cannot read ${key}`);
        }
        return tree[key] ?? [];
      },
      joinPath: joinMockUri,
    };
    return { fs, visited, findFiles };
  }

  it("traverses virtual workspaces in BFS order, handles FileType.Unknown, and skips symlinks & excluded dirs", async () => {
    const folder = makeFolder(overleafUri("proj-1", "/"));
    const { fs, visited, findFiles } = makeVirtualFs({
      "/": [
        ["main.tex", FILE_TYPE.File],
        ["unknown-file.tex", FILE_TYPE.Unknown],
        ["plot.png", FILE_TYPE.File],
        ["main.bbl", FILE_TYPE.Unknown],
        ["symlink-only.tex", FILE_TYPE.SymbolicLink],
        ["symlink-file.tex", FILE_TYPE.File | FILE_TYPE.SymbolicLink],
        ["symlink-dir", FILE_TYPE.Directory | FILE_TYPE.SymbolicLink],
        ["chapters", FILE_TYPE.Directory],
        ["appendix", FILE_TYPE.Directory],
        ["node_modules", FILE_TYPE.Directory],
        [".git", FILE_TYPE.Directory],
        [".vscode", FILE_TYPE.Directory],
        [".output", FILE_TYPE.Directory],
      ],
      "/chapters": [
        ["ch1.TEX", FILE_TYPE.File],
        ["nested", FILE_TYPE.Directory],
      ],
      "/appendix": [["app.ltx", FILE_TYPE.Unknown]],
      "/chapters/nested": [["deep.tex", FILE_TYPE.File]],
      "/symlink-dir": [["loop.tex", FILE_TYPE.File]],
      "/node_modules": [["ignored.tex", FILE_TYPE.File]],
      "/.git": [["ignored.tex", FILE_TYPE.File]],
      "/.vscode": [["settings.json", FILE_TYPE.File]],
      "/.output": [["build.tex", FILE_TYPE.File]],
    });

    // All files (no extension filter — used by Preflight)
    const all = await listFolderFilesCore(folder, {}, fs);
    expect(findFiles).not.toHaveBeenCalled();
    expect(visited).toEqual(["/", "/chapters", "/appendix", "/chapters/nested"]);
    expect(all.unreadableRoot).toBe(false);
    expect(all.truncated).toBe(false);
    expect(all.uris.map((u) => u.path)).toEqual([
      "/main.tex",
      "/unknown-file.tex",
      "/plot.png",
      "/main.bbl",
      "/chapters/ch1.TEX",
      "/appendix/app.ltx",
      "/chapters/nested/deep.tex",
    ]);

    // Extension-filtered scan (case-insensitive)
    const texOnly = await listFolderFilesCore(folder, { extensions: [".tex", ".ltx"] }, fs);
    expect(texOnly.uris.map((u) => u.path)).toEqual([
      "/main.tex",
      "/unknown-file.tex",
      "/chapters/ch1.TEX",
      "/appendix/app.ltx",
      "/chapters/nested/deep.tex",
    ]);
    expect(DEFAULT_EXCLUDED_DIRS).toEqual(new Set(["node_modules", ".git", ".vscode", ".output"]));
  });

  it("enforces maxDepth and sets truncated only when non-excluded subdirs are skipped", async () => {
    const folder = makeFolder(overleafUri("proj-1", "/"));
    const { fs } = makeVirtualFs({
      "/": [
        ["root.tex", FILE_TYPE.File],
        ["sub", FILE_TYPE.Directory],
        [".git", FILE_TYPE.Directory],
      ],
      "/sub": [
        ["lvl1.tex", FILE_TYPE.File],
        ["deep", FILE_TYPE.Directory],
      ],
      "/sub/deep": [["lvl2.tex", FILE_TYPE.File]],
    });

    const depth1 = await listFolderFilesCore(folder, { maxDepth: 1 }, fs);
    expect(depth1.uris.map((u) => u.path)).toEqual(["/root.tex", "/sub/lvl1.tex"]);
    expect(depth1.truncated).toBe(true);

    // When only an excluded directory exists at maxDepth, scan is NOT truncated.
    const { fs: excludedOnlyFs } = makeVirtualFs({
      "/": [
        ["root.tex", FILE_TYPE.File],
        ["node_modules", FILE_TYPE.Directory],
      ],
    });
    const depth0 = await listFolderFilesCore(folder, { maxDepth: 0 }, excludedOnlyFs);
    expect(depth0.uris.map((u) => u.path)).toEqual(["/root.tex"]);
    expect(depth0.truncated).toBe(false);
  });

  it("enforces maxResults accurately on virtual workspaces", async () => {
    const folder = makeFolder(overleafUri("proj-1", "/"));
    const { fs } = makeVirtualFs({
      "/": [
        ["a.tex", FILE_TYPE.File],
        ["b.tex", FILE_TYPE.File],
        ["notes.md", FILE_TYPE.File],
      ],
    });

    // Exactly 2 matching .tex files -> not truncated despite non-matching notes.md
    const exact = await listFolderFilesCore(
      folder,
      { extensions: [".tex"], maxResults: 2 },
      fs,
    );
    expect(exact.uris.map((u) => u.path)).toEqual(["/a.tex", "/b.tex"]);
    expect(exact.truncated).toBe(false);

    // maxResults: 1 with 2 matching .tex files -> truncated
    const capped = await listFolderFilesCore(
      folder,
      { extensions: [".tex"], maxResults: 1 },
      fs,
    );
    expect(capped.uris.map((u) => u.path)).toEqual(["/a.tex"]);
    expect(capped.truncated).toBe(true);

    // Queued subdir remaining after reaching maxResults -> truncated without reading subdir
    const { fs: subFs, visited } = makeVirtualFs({
      "/": [
        ["sub", FILE_TYPE.Directory],
        ["a.tex", FILE_TYPE.File],
        ["b.tex", FILE_TYPE.File],
      ],
      "/sub": [["c.tex", FILE_TYPE.File]],
    });
    const cappedBeforeSub = await listFolderFilesCore(folder, { maxResults: 2 }, subFs);
    expect(cappedBeforeSub.uris.map((u) => u.path)).toEqual(["/a.tex", "/b.tex"]);
    expect(cappedBeforeSub.truncated).toBe(true);
    expect(visited).toEqual(["/"]);
  });

  it("reports unreadableRoot when root readDirectory throws, but tolerates nested dir errors", async () => {
    const folder = makeFolder(overleafUri("proj-1", "/"));

    const { fs: brokenRootFs } = makeVirtualFs({}, new Set(["/"]));
    expect(await listFolderFilesCore(folder, {}, brokenRootFs)).toEqual({
      uris: [],
      unreadableRoot: true,
      truncated: false,
    });

    const { fs: partialFs } = makeVirtualFs(
      {
        "/": [
          ["main.tex", FILE_TYPE.File],
          ["broken", FILE_TYPE.Directory],
          ["good", FILE_TYPE.Directory],
        ],
        "/good": [["ok.tex", FILE_TYPE.File]],
      },
      new Set(["/broken"]),
    );
    const partial = await listFolderFilesCore(folder, {}, partialFs);
    expect(partial.unreadableRoot).toBe(false);
    expect(partial.truncated).toBe(false);
    expect(partial.uris.map((u) => u.path)).toEqual(["/main.tex", "/good/ok.tex"]);
  });
});

describe("readFilesWithOverlayCore", () => {
  it("overlays unsaved open editor buffers without calling readFile and appends newly opened folder buffers", async () => {
    const folder = makeFolder(overleafUri("proj-1", "/"));
    const mainUri = overleafUri("proj-1", "/main.tex");
    const introUri = overleafUri("proj-1", "/chapters/intro.tex");
    const unsavedNewUri = overleafUri("proj-1", "/chapters/new.tex");
    const excludedOpenUri = overleafUri("proj-1", "/.output/generated.tex");
    const wrongExtOpenUri = overleafUri("proj-1", "/README.md");
    const otherProjectOpenUri = overleafUri("proj-2", "/main.tex");
    const untitledOpenUri = makeUri("untitled", "", "/Untitled-1");

    const diskContents = new Map<string, string>([
      [mainUri.toString(), "\\section{Saved Main}"],
      [introUri.toString(), "\\section{Saved Intro αβγ}"],
    ]);

    const readFile = vi.fn(async (uri: UriLike) => {
      const text = diskContents.get(uri.toString());
      if (text === undefined) throw new Error(`Missing ${uri.toString()}`);
      return encodeUtf8(text);
    });

    const openDocuments: OpenTextDocumentLike<UriLike>[] = [
      { uri: mainUri, getText: () => "\\section{Unsaved Main Edit}" },
      { uri: unsavedNewUri, getText: () => "\\section{New Unsaved Chapter}" },
      { uri: excludedOpenUri, getText: () => "\\section{Excluded}" },
      { uri: wrongExtOpenUri, getText: () => "# Readme" },
      { uri: otherProjectOpenUri, getText: () => "\\section{Other Project}" },
      { uri: untitledOpenUri, getText: () => "\\section{Untitled}" },
    ];

    const fs: ReadFilesFs<UriLike> = { readFile, openDocuments };

    const files = await readFilesWithOverlayCore(
      folder,
      [mainUri, introUri, mainUri], // includes duplicate URI to verify deduplication
      { extensions: [".tex", ".ltx"] },
      fs,
    );

    // mainUri was overlaid from openDocuments so readFile should ONLY be called for introUri!
    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledWith(introUri);

    expect(files).toEqual([
      { uri: mainUri, relativePath: "main.tex", content: "\\section{Unsaved Main Edit}" },
      { uri: introUri, relativePath: "chapters/intro.tex", content: "\\section{Saved Intro αβγ}" },
      { uri: unsavedNewUri, relativePath: "chapters/new.tex", content: "\\section{New Unsaved Chapter}" },
    ]);
  });

  it("ignores open documents in sibling prefix folders", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const siblingDoc: OpenTextDocumentLike<UriLike> = {
      uri: fileUri("/workspace/proj2/leak.tex"),
      getText: () => "\\label{sec:leak}",
    };
    const insideDoc: OpenTextDocumentLike<UriLike> = {
      uri: fileUri("/workspace/proj/ok.tex"),
      getText: () => "\\label{sec:ok}",
    };

    const files = await readFilesWithOverlayCore(
      folder,
      [],
      { extensions: [".tex"] },
      {
        readFile: async () => new Uint8Array(),
        openDocuments: [siblingDoc, insideDoc],
      },
    );

    expect(files.map((file) => file.relativePath)).toEqual(["ok.tex"]);
  });

  it("ignores out-of-folder URIs passed in uris and reads remaining files", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const outsideUri = fileUri("/workspace/proj2/secret.tex");
    const insideUri = fileUri("/workspace/proj/main.tex");
    const readFile = vi.fn(async () => encodeUtf8("\\section{Main}"));

    const files = await readFilesWithOverlayCore(
      folder,
      [outsideUri, insideUri],
      { extensions: [".tex"] },
      { readFile },
    );

    expect(readFile).toHaveBeenCalledTimes(1);
    expect(readFile).toHaveBeenCalledWith(insideUri);
    expect(files.map((file) => file.relativePath)).toEqual(["main.tex"]);
  });

  it("reads files in bounded concurrent batches and survives per-file read errors", async () => {
    const folder = makeFolder(fileUri("/workspace/proj"));
    const uris = Array.from({ length: 7 }, (_, index) =>
      fileUri(`/workspace/proj/part${index}.tex`),
    );

    let inFlight = 0;
    let peakInFlight = 0;

    const fs: ReadFilesFs<UriLike> = {
      readFile: async (uri) => {
        inFlight += 1;
        peakInFlight = Math.max(peakInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight -= 1;
        if (uri.path.endsWith("part2.tex") || uri.path.endsWith("part5.tex")) {
          throw new Error("EACCES");
        }
        return encodeUtf8(`content of ${posix.basename(uri.path)}`);
      },
    };

    const files = await readFilesWithOverlayCore(folder, uris, { batchSize: 3 }, fs);

    expect(peakInFlight).toBeLessThanOrEqual(3);
    expect(peakInFlight).toBeGreaterThan(1);
    expect(files.map((file) => file.relativePath)).toEqual([
      "part0.tex",
      "part1.tex",
      "part3.tex",
      "part4.tex",
      "part6.tex",
    ]);
    expect(files[0]?.content).toBe("content of part0.tex");
    expect(files[4]?.content).toBe("content of part6.tex");
  });
});
