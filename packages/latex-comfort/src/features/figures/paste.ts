import { posix } from "node:path";
import { escapeSnippetPlaceholder, escapeSnippetText } from "../snippets/escape";

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "application/pdf": ".pdf",
};

const VALID_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".pdf", ".eps"]);
const GENERIC_BASE_NAMES = new Set(["image", "screenshot", "pasted-image", "clipboard"]);

export function extensionForMime(mimeType: string, fallbackName?: string): string | undefined {
  const normalized = mimeType.trim().toLowerCase().split(";")[0] ?? "";
  const mapped = MIME_EXTENSIONS[normalized];
  if (mapped) return mapped;
  if (fallbackName) {
    const dot = fallbackName.lastIndexOf(".");
    if (dot > 0) {
      const ext = fallbackName.slice(dot).toLowerCase();
      if (VALID_IMAGE_EXTENSIONS.has(ext)) return ext;
    }
  }
  return undefined;
}

export function slugifyFigureName(base: string): string {
  const slug = base
    .toLowerCase()
    .replace(/\.[^.]+$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "figure";
}

function timestampName(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [
    "fig-",
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "-",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
  ].join("");
}

export function nextFigureFileName(
  existingNames: ReadonlySet<string>,
  baseName: string,
  extension: string,
  now = new Date(),
): string {
  const slug = slugifyFigureName(baseName);
  const stem = GENERIC_BASE_NAMES.has(slug) ? timestampName(now) : slug;
  const lowerExisting = new Set([...existingNames].map((name) => name.toLowerCase()));

  const first = `${stem}${extension}`;
  if (!lowerExisting.has(first.toLowerCase())) return first;

  let suffix = 2;
  while (lowerExisting.has(`${stem}-${suffix}${extension}`.toLowerCase())) {
    suffix += 1;
  }
  return `${stem}-${suffix}${extension}`;
}

/**
 * Validates and normalizes the `latexComfort.figures.directory` setting into a safe
 * workspace-relative POSIX directory path. Returns `undefined` for absolute paths or
 * paths containing `..` traversal segments.
 */
export function resolveFiguresDirectory(raw: string | undefined): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "figures";
  if (trimmed.includes("\0")) return undefined;

  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || /^[A-Za-z]:/.test(trimmed)) {
    return undefined;
  }

  const posixRaw = trimmed.replace(/\\/g, "/");
  if (posixRaw.split("/").some((segment) => segment === "..")) {
    return undefined;
  }

  const normalized = posix.normalize(posixRaw).replace(/\/+$/g, "");
  if (!normalized || normalized === ".") return ".";

  if (
    normalized.startsWith("/")
    || normalized === ".."
    || normalized.startsWith("../")
    || normalized.split("/").some((segment) => segment === "..")
  ) {
    return undefined;
  }

  return normalized;
}

export function buildFigureSnippet(options: {
  relativePath: string;
  labelSlug: string;
  width: string;
}): string {
  const posixPath = options.relativePath.replace(/\\/g, "/");
  const width = options.width.trim() || "0.8\\linewidth";
  const label = escapeSnippetPlaceholder(slugifyFigureName(options.labelSlug));
  return [
    escapeSnippetText("\\begin{figure}[htbp]"),
    escapeSnippetText("  \\centering"),
    escapeSnippetText(`  \\includegraphics[width=${width}]{${posixPath}}`),
    `${escapeSnippetText("  \\caption{")}\${1:Caption}}`,
    `${escapeSnippetText("  \\label{fig:")}\${2:${label}}}`,
    escapeSnippetText("\\end{figure}"),
  ].join("\n");
}
