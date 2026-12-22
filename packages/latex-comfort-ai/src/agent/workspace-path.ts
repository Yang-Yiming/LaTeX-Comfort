import { readlinkSync, realpathSync } from "node:fs";
import nodePath from "node:path";

const MAX_SYMLINK_HOPS = 40;

function isErrnoCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

/**
 * Resolves `target` to its canonical real path, following symlinks even when
 * the final target (or trailing segments beneath a symlinked directory) does
 * not exist yet. Returns `undefined` if a symlink loop is detected.
 */
function resolveRealPath(target: string): string | undefined {
  let current = nodePath.resolve(target);
  let missing: string[] = [];
  let hops = 0;

  for (;;) {
    try {
      const real = realpathSync(current);
      return missing.length ? nodePath.join(real, ...missing.reverse()) : real;
    } catch (error) {
      if (isErrnoCode(error, "ELOOP")) return undefined;
      try {
        const linkTarget = readlinkSync(current);
        hops += 1;
        if (hops > MAX_SYMLINK_HOPS) return undefined;
        const baseDir = realpathSync(nodePath.dirname(current));
        const resolvedLink = nodePath.resolve(baseDir, linkTarget);
        current = missing.length
          ? nodePath.join(resolvedLink, ...missing.reverse())
          : resolvedLink;
        missing = [];
        continue;
      } catch (linkError) {
        if (isErrnoCode(linkError, "ELOOP")) return undefined;
        // Not a symlink (or inaccessible); step up to the parent directory.
      }
      const parent = nodePath.dirname(current);
      if (parent === current) {
        return missing.length
          ? nodePath.join(current, ...missing.reverse())
          : current;
      }
      missing.push(nodePath.basename(current));
      current = parent;
    }
  }
}

function isRelativeInside(relative: string): boolean {
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${nodePath.sep}`) &&
      !nodePath.isAbsolute(relative))
  );
}

/**
 * Resolves `candidate` within `root` and returns the canonical in-root path
 * only if its real target (following symlinks) stays inside `root`.
 */
export function resolvePathInsideRoot(
  root: string,
  candidate: string,
): string | undefined {
  if (!candidate) return undefined;
  const realRoot = resolveRealPath(root);
  if (!realRoot) return undefined;
  const absolute = nodePath.isAbsolute(candidate)
    ? nodePath.normalize(candidate)
    : nodePath.resolve(root, candidate);
  const realCandidate = resolveRealPath(absolute);
  if (!realCandidate) return undefined;
  const relative = nodePath.relative(realRoot, realCandidate);
  if (!isRelativeInside(relative)) return undefined;
  return relative === ""
    ? nodePath.resolve(root)
    : nodePath.resolve(root, relative);
}

/** True when `candidate` resolves inside `root` after following symlinks. */
export function isPathInsideRoot(root: string, candidate: string): boolean {
  return resolvePathInsideRoot(root, candidate) !== undefined;
}

/**
 * Returns the contained absolute path for `candidate` against the first
 * matching workspace root, or `undefined` if `candidate` escapes every root.
 */
export function containedPathInRoots(
  roots: readonly string[],
  candidate: string,
): string | undefined {
  for (const root of roots) {
    const resolved = resolvePathInsideRoot(root, candidate);
    if (resolved) return resolved;
  }
  return undefined;
}
