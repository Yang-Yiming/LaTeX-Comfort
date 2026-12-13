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

export function buildFigureSnippet(options: {
  relativePath: string;
  labelSlug: string;
  width: string;
}): string {
  const posixPath = options.relativePath.replace(/\\/g, "/");
  const width = options.width.trim() || "0.8\\linewidth";
  const label = slugifyFigureName(options.labelSlug);
  return [
    "\\begin{figure}[htbp]",
    "  \\centering",
    `  \\includegraphics[width=${width}]{${posixPath}}`,
    "  \\caption{${1:Caption}}",
    `  \\label{fig:\${2:${label}}}`,
    "\\end{figure}",
  ].join("\n");
}
