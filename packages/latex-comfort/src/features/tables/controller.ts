import * as path from "node:path";
import * as vscode from "vscode";
import { slugifyFigureName } from "../figures/paste";
import { parseDelimitedTable, tableToBooktabsLatex } from "./convert";

export const PASTE_TABLE_COMMAND = "latexComfort.tables.pasteFromClipboard";
export const IMPORT_TABLE_COMMAND = "latexComfort.tables.importFile";

const LATEX_LANGUAGES = new Set(["latex", "tex", "latex-expl3"]);

function isLatexEditor(editor: vscode.TextEditor): boolean {
  return LATEX_LANGUAGES.has(editor.document.languageId)
    || /\.(?:tex|ltx)$/iu.test(editor.document.fileName);
}

async function pasteTableFromClipboard(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isLatexEditor(editor)) {
    void vscode.window.showInformationMessage("Open a LaTeX editor before pasting a table.");
    return;
  }
  const raw = await vscode.env.clipboard.readText();
  const rows = parseDelimitedTable(raw);
  if (rows.length === 0) {
    void vscode.window.showInformationMessage("Clipboard does not contain CSV, TSV, or Markdown table data.");
    return;
  }
  const latex = tableToBooktabsLatex(rows, { asSnippet: true });
  await editor.insertSnippet(new vscode.SnippetString(latex));
}

async function importTableFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isLatexEditor(editor)) {
    void vscode.window.showInformationMessage("Open a LaTeX editor before importing a table.");
    return;
  }
  const picked = await vscode.window.showOpenDialog({
    title: "Import CSV/TSV Table",
    canSelectMany: false,
    filters: { Tables: ["csv", "tsv", "txt"] },
  });
  const uri = picked?.[0];
  if (!uri) return;

  const raw = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
  const rows = parseDelimitedTable(raw);
  if (rows.length === 0) {
    void vscode.window.showWarningMessage("Could not parse tabular rows from the selected file.");
    return;
  }
  const label = slugifyFigureName(path.basename(uri.path));
  const latex = tableToBooktabsLatex(rows, { label, asSnippet: true });
  await editor.insertSnippet(new vscode.SnippetString(latex));
}

export function registerTableCommands(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(PASTE_TABLE_COMMAND, () => void pasteTableFromClipboard()),
    vscode.commands.registerCommand(IMPORT_TABLE_COMMAND, () => void importTableFile()),
  ];
}
