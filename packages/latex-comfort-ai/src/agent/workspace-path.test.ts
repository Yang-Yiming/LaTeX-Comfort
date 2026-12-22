import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  containedPathInRoots,
  isPathInsideRoot,
  resolvePathInsideRoot,
} from "./workspace-path";

describe("workspace path containment", () => {
  const tempDirs: string[] = [];

  function makeTempDir(): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), "latex-comfort-path-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("allows relative and absolute files inside the workspace root", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    mkdirSync(path.join(workspace, "sections"), { recursive: true });
    const intro = path.join(workspace, "sections", "intro.tex");
    writeFileSync(intro, "\\section{Intro}\n");

    expect(resolvePathInsideRoot(workspace, "sections/intro.tex")).toBe(intro);
    expect(resolvePathInsideRoot(workspace, intro)).toBe(intro);
    expect(isPathInsideRoot(workspace, "sections/intro.tex")).toBe(true);
  });

  it("rejects parent traversal and sibling prefix collisions", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    const sibling = path.join(base, "workspace-other");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(sibling, { recursive: true });
    const secret = path.join(sibling, "secret.tex");
    writeFileSync(secret, "secret\n");

    expect(resolvePathInsideRoot(workspace, "../workspace-other/secret.tex")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, secret)).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, "..")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, "")).toBeUndefined();
  });

  it("blocks file symlinks pointing outside the workspace", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(outside, { recursive: true });
    const secret = path.join(outside, "secret.tex");
    writeFileSync(secret, "top secret\n");

    const escapeLink = path.join(workspace, "escape.tex");
    symlinkSync(secret, escapeLink);

    expect(resolvePathInsideRoot(workspace, "escape.tex")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, escapeLink)).toBeUndefined();
    expect(containedPathInRoots([workspace], escapeLink)).toBeUndefined();
    expect(isPathInsideRoot(workspace, escapeLink)).toBe(false);
  });

  it("blocks directory symlinks escaping the workspace for existing and new files", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    mkdirSync(path.join(workspace, "sub"), { recursive: true });
    mkdirSync(outside, { recursive: true });
    const existingOutside = path.join(outside, "notes.tex");
    writeFileSync(existingOutside, "outside\n");

    const dirLink = path.join(workspace, "sub", "linked-out");
    symlinkSync(outside, dirLink);

    expect(resolvePathInsideRoot(workspace, "sub/linked-out/notes.tex")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, "sub/linked-out/new-file.tex")).toBeUndefined();
    expect(
      resolvePathInsideRoot(workspace, path.join(dirLink, "deep", "future.tex")),
    ).toBeUndefined();
  });

  it("blocks dangling symlinks targeting paths outside the workspace", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    const outside = path.join(base, "outside");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(outside, { recursive: true });

    const dangling = path.join(workspace, "dangling.tex");
    symlinkSync(path.join(outside, "not-yet-created.tex"), dangling);

    expect(resolvePathInsideRoot(workspace, "dangling.tex")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, dangling)).toBeUndefined();
  });

  it("allows internal symlinks whose real target stays inside the workspace", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    mkdirSync(path.join(workspace, "sections"), { recursive: true });
    const target = path.join(workspace, "sections", "real.tex");
    writeFileSync(target, "real\n");

    const internalLink = path.join(workspace, "alias.tex");
    symlinkSync(path.join("sections", "real.tex"), internalLink);

    expect(resolvePathInsideRoot(workspace, "alias.tex")).toBe(target);
    expect(containedPathInRoots([workspace], internalLink)).toBe(target);
  });

  it("allows files inside the workspace whose name begins with two dots", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    mkdirSync(workspace, { recursive: true });
    const dotdotFile = path.join(workspace, "..draft.tex");
    writeFileSync(dotdotFile, "draft\n");

    expect(resolvePathInsideRoot(workspace, "..draft.tex")).toBe(dotdotFile);
  });

  it("rejects symlink loops safely", () => {
    const base = makeTempDir();
    const workspace = path.join(base, "workspace");
    mkdirSync(workspace, { recursive: true });

    const loopA = path.join(workspace, "loop-a");
    const loopB = path.join(workspace, "loop-b");
    symlinkSync(loopB, loopA);
    symlinkSync(loopA, loopB);

    expect(resolvePathInsideRoot(workspace, "loop-a")).toBeUndefined();
    expect(resolvePathInsideRoot(workspace, "loop-a/child.tex")).toBeUndefined();
  });

  it("searches across multiple workspace roots", () => {
    const base = makeTempDir();
    const rootA = path.join(base, "root-a");
    const rootB = path.join(base, "root-b");
    mkdirSync(rootA, { recursive: true });
    mkdirSync(rootB, { recursive: true });
    const fileB = path.join(rootB, "paper.tex");
    writeFileSync(fileB, "paper\n");

    expect(containedPathInRoots([rootA, rootB], fileB)).toBe(fileB);
    expect(containedPathInRoots([rootA], fileB)).toBeUndefined();
  });
});
