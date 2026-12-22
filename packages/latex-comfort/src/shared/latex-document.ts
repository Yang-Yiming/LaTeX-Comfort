import type * as vscode from "vscode";

export const LATEX_LANGUAGE_IDS = ["latex", "tex", "latex-expl3"] as const;

export const LATEX_LANGUAGES: ReadonlySet<string> = new Set<string>(LATEX_LANGUAGE_IDS);

export const LATEX_SELECTOR: vscode.DocumentSelector = LATEX_LANGUAGE_IDS.map((language) => ({
  language,
}));

export const TEX_EXTENSIONS = [".tex", ".ltx"] as const;

export const EXTENDED_TEX_EXTENSIONS = [".tex", ".ltx", ".ctx"] as const;

export type DocumentLike = {
  readonly languageId: string;
  readonly fileName?: string;
  readonly uri?: { readonly path: string };
};

export type EditorLike = {
  readonly document: DocumentLike;
};

export function latexSelectorForScheme(scheme: string, pattern?: string): vscode.DocumentSelector {
  const filters: vscode.DocumentFilter[] = LATEX_LANGUAGE_IDS.map((language) => ({
    scheme,
    language,
  }));
  if (pattern) {
    filters.push({ scheme, pattern });
  }
  return filters;
}

export function isLatexPath(
  path: string,
  extensions: readonly string[] = TEX_EXTENSIONS,
): boolean {
  if (!path || extensions.length === 0) return false;
  const lower = path.toLowerCase();
  return extensions.some((ext) => lower.endsWith(ext.toLowerCase()));
}

export function isLatexDocument(
  doc: DocumentLike,
  extensions: readonly string[] = TEX_EXTENSIONS,
): boolean {
  if (LATEX_LANGUAGES.has(doc.languageId)) return true;
  const path = doc.uri?.path || doc.fileName || "";
  return isLatexPath(path, extensions);
}

export function isLatexEditor<T extends EditorLike>(
  editor: T | undefined,
  extensions: readonly string[] = TEX_EXTENSIONS,
): editor is T {
  return editor !== undefined && isLatexDocument(editor.document, extensions);
}

export function isBibDocument(doc: DocumentLike): boolean {
  if (doc.languageId === "bibtex") return true;
  const path = doc.uri?.path || doc.fileName || "";
  return path.toLowerCase().endsWith(".bib");
}
