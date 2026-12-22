import { posix } from "node:path";
import { citationRanges } from "../papers/citations";
import { extractLabels } from "../refs/labels";

export type PreflightCategory = "arxiv" | "references" | "anonymity" | "todos";
export type PreflightSeverity = "error" | "warning" | "info";

export type PreflightIssue = {
  category: PreflightCategory;
  severity: PreflightSeverity;
  message: string;
  file?: string;
  line?: number;
  detail?: string;
};

export type PreflightProjectInput = {
  texFiles: Array<{ path: string; content: string }>;
  bibKeys?: ReadonlySet<string>;
  projectFiles: readonly string[];
  hasBbl: boolean;
};

const REF_PATTERN = /\\(?!(?:hyper|h)ref\b)([A-Za-z]*ref)\*?(?:\[[^\]]*\]\s*)*\{([^}]*)\}/gi;
const HYPERREF_PATTERN = /\\hyperref\*?\s*\[([^\]]*)\]/gi;
const INCLUDE_GRAPHICS_PATTERN = /\\includegraphics(?:\[[^\]]*\])?\{([^}]*)\}/g;
const GRAPHICS_PATH_PATTERN = /\\graphicspath\s*\{/g;
const INPUT_FILE_PATTERN = /\\(?:input|include)\{([^}]*)\}/g;
const THANKS_OR_ACK_PATTERN = /\\thanks\s*\{|\\section\*?\s*\{\s*Acknowledg(?:e)?ments?\s*\}/i;
const REPO_URL_PATTERN = /https?:\/\/(?:www\.)?(?:github|gitlab)\.com\/[^\s}]+/gi;
const TODO_COMMAND_PATTERN = /\\todo(?:\[[^\]]*\])?\{([^}]*)\}|\\textcolor\{red\}\{([^}]*)\}/i;
const GRAPHIC_EXTENSIONS = ["", ".pdf", ".png", ".jpg", ".jpeg", ".eps"];

function commentStartIndex(line: string): number {
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] !== "%") continue;
    let slashes = 0;
    while (line[index - 1 - slashes] === "\\") slashes += 1;
    if (slashes % 2 === 0) return index;
  }
  return -1;
}

function splitLineComment(line: string): { code: string; comment: string } {
  const index = commentStartIndex(line);
  if (index === -1) return { code: line, comment: "" };
  return { code: line.slice(0, index), comment: line.slice(index + 1) };
}

function extractGraphicsPaths(texFiles: readonly { path: string; content: string }[]): string[] {
  const dirs = new Set<string>();

  for (const tex of texFiles) {
    const codeOnly = tex.content
      .split(/\r?\n/)
      .map((line) => splitLineComment(line).code)
      .join("\n");
    const texDir = posix.dirname(tex.path.replace(/\\/g, "/"));

    GRAPHICS_PATH_PATTERN.lastIndex = 0;
    for (let match = GRAPHICS_PATH_PATTERN.exec(codeOnly); match; match = GRAPHICS_PATH_PATTERN.exec(codeOnly)) {
      const openIndex = match.index + match[0].length - 1;
      let depth = 1;
      let cursor = openIndex + 1;
      while (cursor < codeOnly.length && depth > 0) {
        const ch = codeOnly[cursor];
        if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
        cursor += 1;
      }
      if (depth !== 0) continue;

      const body = codeOnly.slice(openIndex + 1, cursor - 1);
      for (const entry of body.matchAll(/\{([^{}]+)\}/g)) {
        const cleaned = (entry[1] ?? "")
          .trim()
          .replace(/^["']|["']$/g, "")
          .replace(/\\/g, "/");
        if (!cleaned) continue;

        const normalized = posix.normalize(cleaned).replace(/^\.\//, "").replace(/\/+$/g, "");
        if (normalized && normalized !== ".") {
          dirs.add(normalized);
        }
        if (texDir && texDir !== ".") {
          const fromTexDir = posix.normalize(posix.join(texDir, cleaned)).replace(/^\.\//, "").replace(/\/+$/g, "");
          if (fromTexDir && fromTexDir !== ".") {
            dirs.add(fromTexDir);
          }
        }
      }
    }
  }

  return [...dirs];
}

function resolveProjectAsset(
  sourceFile: string,
  refPath: string,
  extensions: readonly string[],
  exactSet: ReadonlySet<string>,
  lowerMap: ReadonlyMap<string, string>,
  searchDirs: readonly string[] = [],
): { kind: "exact" } | { kind: "case-mismatch"; actual: string } | { kind: "missing" } {
  const cleaned = refPath.trim().replace(/^["']|["']$/g, "").replace(/\\/g, "/");
  if (!cleaned) return { kind: "exact" };

  const sourceDir = posix.dirname(sourceFile);
  const bases = [
    cleaned,
    ...(sourceDir !== "." ? [posix.normalize(posix.join(sourceDir, cleaned))] : []),
    ...searchDirs.map((dir) => posix.normalize(posix.join(dir, cleaned))),
  ];
  const candidates: string[] = [];
  for (const base of bases) {
    const normalized = posix.normalize(base).replace(/^\.\//, "");
    for (const ext of extensions) {
      candidates.push(ext && !normalized.toLowerCase().endsWith(ext) ? `${normalized}${ext}` : normalized);
    }
  }

  for (const candidate of candidates) {
    if (exactSet.has(candidate)) return { kind: "exact" };
  }
  for (const candidate of candidates) {
    const actual = lowerMap.get(candidate.toLowerCase());
    if (actual) return { kind: "case-mismatch", actual };
  }
  return { kind: "missing" };
}

export function runSubmissionPreflight(input: PreflightProjectInput): PreflightIssue[] {
  const issues: PreflightIssue[] = [];
  const exactFiles = new Set(input.projectFiles.map((file) => posix.normalize(file.replace(/\\/g, "/"))));
  const lowerFiles = new Map<string, string>();
  for (const file of exactFiles) {
    lowerFiles.set(file.toLowerCase(), file);
  }

  const definedLabels = new Map<string, { file: string; line: number }>();
  const referencedLabels = new Map<string, Array<{ file: string; line: number }>>();
  const citedKeys = new Map<string, Array<{ file: string; line: number }>>();
  const graphicsDirs = extractGraphicsPaths(input.texFiles);
  let totalCitations = 0;

  for (const tex of input.texFiles) {
    const lines = tex.content.split(/\r?\n/);

    for (const label of extractLabels(tex.content, tex.path)) {
      if (!definedLabels.has(label.key)) {
        definedLabels.set(label.key, { file: label.file, line: label.line });
      }
    }

    for (let index = 0; index < lines.length; index += 1) {
      const lineNum = index + 1;
      const { code, comment } = splitLineComment(lines[index]!);

      if (/\b(?:TODO|FIXME|XXX)\b/.test(comment)) {
        issues.push({
          category: "todos",
          severity: "info",
          message: `Comment marker: ${comment.trim().slice(0, 80)}`,
          file: tex.path,
          line: lineNum,
        });
      }

      if (TODO_COMMAND_PATTERN.test(code)) {
        issues.push({
          category: "todos",
          severity: "warning",
          message: "Draft \\todo or \\textcolor{red} markup found",
          file: tex.path,
          line: lineNum,
        });
      }

      if (THANKS_OR_ACK_PATTERN.test(code)) {
        issues.push({
          category: "anonymity",
          severity: "warning",
          message: "Potential anonymity leak (\\thanks or Acknowledgements section)",
          file: tex.path,
          line: lineNum,
        });
      }

      REPO_URL_PATTERN.lastIndex = 0;
      for (let repoMatch = REPO_URL_PATTERN.exec(code); repoMatch; repoMatch = REPO_URL_PATTERN.exec(code)) {
        issues.push({
          category: "anonymity",
          severity: "warning",
          message: `Potential identifying repository URL: ${repoMatch[0]}`,
          file: tex.path,
          line: lineNum,
        });
      }

      REF_PATTERN.lastIndex = 0;
      for (let match = REF_PATTERN.exec(code); match; match = REF_PATTERN.exec(code)) {
        const keys = (match[2] ?? "")
          .split(",")
          .map((key) => key.trim())
          .filter(Boolean);
        for (const key of keys) {
          const list = referencedLabels.get(key) ?? [];
          list.push({ file: tex.path, line: lineNum });
          referencedLabels.set(key, list);
        }
      }

      HYPERREF_PATTERN.lastIndex = 0;
      for (let match = HYPERREF_PATTERN.exec(code); match; match = HYPERREF_PATTERN.exec(code)) {
        const key = (match[1] ?? "").trim();
        if (!key) continue;
        const list = referencedLabels.get(key) ?? [];
        list.push({ file: tex.path, line: lineNum });
        referencedLabels.set(key, list);
      }

      INCLUDE_GRAPHICS_PATTERN.lastIndex = 0;
      for (let match = INCLUDE_GRAPHICS_PATTERN.exec(code); match; match = INCLUDE_GRAPHICS_PATTERN.exec(code)) {
        const refPath = (match[1] ?? "").trim();
        const status = resolveProjectAsset(tex.path, refPath, GRAPHIC_EXTENSIONS, exactFiles, lowerFiles, graphicsDirs);
        if (status.kind === "case-mismatch") {
          issues.push({
            category: "arxiv",
            severity: "error",
            message: `Filename case mismatch for "${refPath}" (disk: "${status.actual}")`,
            detail: "Fails on case-sensitive Linux builds such as arXiv.",
            file: tex.path,
            line: lineNum,
          });
        } else if (status.kind === "missing") {
          issues.push({
            category: "arxiv",
            severity: "warning",
            message: `Missing image asset "${refPath}"`,
            file: tex.path,
            line: lineNum,
          });
        }
      }

      INPUT_FILE_PATTERN.lastIndex = 0;
      for (let match = INPUT_FILE_PATTERN.exec(code); match; match = INPUT_FILE_PATTERN.exec(code)) {
        const refPath = (match[1] ?? "").trim();
        const status = resolveProjectAsset(tex.path, refPath, ["", ".tex"], exactFiles, lowerFiles);
        if (status.kind === "case-mismatch") {
          issues.push({
            category: "arxiv",
            severity: "error",
            message: `Filename case mismatch for "\\input{${refPath}}" (disk: "${status.actual}")`,
            detail: "Fails on case-sensitive Linux builds such as arXiv.",
            file: tex.path,
            line: lineNum,
          });
        } else if (status.kind === "missing") {
          issues.push({
            category: "arxiv",
            severity: "warning",
            message: `Missing included file "${refPath}"`,
            file: tex.path,
            line: lineNum,
          });
        }
      }
    }

    const lineStarts: number[] = [0];
    for (let index = 0; index < tex.content.length; index += 1) {
      if (tex.content.charCodeAt(index) === 10) lineStarts.push(index + 1);
    }
    let lineIndex = 0;
    for (const cite of citationRanges(tex.content)) {
      while (lineIndex + 1 < lineStarts.length && lineStarts[lineIndex + 1]! <= cite.start) {
        lineIndex += 1;
      }
      if (cite.command.toLowerCase() !== "nocite") totalCitations += 1;
      const lower = cite.key.toLowerCase();
      const list = citedKeys.get(lower) ?? [];
      list.push({ file: tex.path, line: lineIndex + 1 });
      citedKeys.set(lower, list);
    }
  }

  for (const [key, uses] of referencedLabels) {
    if (!definedLabels.has(key)) {
      for (const use of uses) {
        issues.push({
          category: "references",
          severity: "error",
          message: `Undefined label reference "\\ref{${key}}"`,
          file: use.file,
          line: use.line,
        });
      }
    }
  }

  for (const [key, def] of definedLabels) {
    if (!referencedLabels.has(key)) {
      issues.push({
        category: "references",
        severity: "info",
        message: `Unused label "${key}"`,
        file: def.file,
        line: def.line,
      });
    }
  }

  if (input.bibKeys) {
    const lowerBibKeys = new Set([...input.bibKeys].map((key) => key.toLowerCase()));
    for (const [key, uses] of citedKeys) {
      if (!lowerBibKeys.has(key)) {
        for (const use of uses) {
          issues.push({
            category: "references",
            severity: "error",
            message: `Undefined citation key "${key}"`,
            file: use.file,
            line: use.line,
          });
        }
      }
    }
    for (const bibKey of input.bibKeys) {
      if (!citedKeys.has(bibKey.toLowerCase())) {
        issues.push({
          category: "references",
          severity: "info",
          message: `Uncited bibliography entry "${bibKey}"`,
        });
      }
    }
  }

  if (totalCitations > 0 && !input.hasBbl) {
    issues.push({
      category: "arxiv",
      severity: "info",
      message: "No .bbl file found in workspace",
      detail: "Compile once locally and include the .bbl file when submitting to arXiv.",
    });
  }

  return issues;
}
