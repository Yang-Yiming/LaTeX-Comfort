import * as vscode from "vscode";
import { searchLatexSymbols, type LatexSymbol } from "./catalog";

export const INSERT_SYMBOL_COMMAND = "latexComfort.insertSymbol";

const LATEX_LANGUAGES = new Set(["latex", "tex", "latex-expl3"]);

const ARGUMENT_SNIPPETS: Readonly<Record<string, string>> = {
  "\\binom": "\\binom{${1:n}}{${2:k}}",
  "\\frac": "\\frac{${1:numerator}}{${2:denominator}}",
  "\\mathbb": "\\mathbb{${1:R}}",
  "\\mathbf": "\\mathbf{${1:v}}",
  "\\mathcal": "\\mathcal{${1:F}}",
  "\\mathrm": "\\mathrm{${1:text}}",
  "\\operatorname": "\\operatorname{${1:name}}",
  "\\overset": "\\overset{${1:top}}{${2:base}}",
  "\\sqrt": "\\sqrt{${1:x}}",
  "\\text": "\\text{${1:text}}",
  "\\underset": "\\underset{${1:bottom}}{${2:base}}",
};

function isLatexEditor(editor: vscode.TextEditor): boolean {
  return LATEX_LANGUAGES.has(editor.document.languageId)
    || /\.(?:tex|ltx)$/iu.test(editor.document.fileName);
}

function symbolItem(symbol: LatexSymbol): vscode.QuickPickItem & { symbol: LatexSymbol } {
  return {
    label: symbol.command,
    description: symbol.label,
    detail: symbol.category,
    alwaysShow: true,
    symbol,
  };
}

export async function insertLatexSymbol(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !isLatexEditor(editor)) return;
  const quickPick = vscode.window.createQuickPick<vscode.QuickPickItem & { symbol: LatexSymbol }>();
  quickPick.title = "Insert LaTeX Symbol";
  quickPick.placeholder = "Search by command, symbol name, category, or keyword";
  quickPick.matchOnDescription = true;
  quickPick.matchOnDetail = true;
  quickPick.items = searchLatexSymbols("").map(symbolItem);

  const picked = await new Promise<(vscode.QuickPickItem & { symbol: LatexSymbol }) | undefined>((resolve) => {
    let resolved = false;
    const finish = (item?: vscode.QuickPickItem & { symbol: LatexSymbol }) => {
      if (resolved) return;
      resolved = true;
      quickPick.dispose();
      resolve(item);
    };
    quickPick.onDidChangeValue((value) => {
      quickPick.items = searchLatexSymbols(value).map(symbolItem);
    });
    quickPick.onDidAccept(() => finish(quickPick.selectedItems[0]));
    quickPick.onDidHide(() => finish(undefined));
    quickPick.show();
  });

  if (!picked) return;
  const template = ARGUMENT_SNIPPETS[picked.symbol.command] ?? picked.symbol.command;
  await editor.insertSnippet(new vscode.SnippetString(template));
}

export function registerSymbolCommands(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand(INSERT_SYMBOL_COMMAND, () => void insertLatexSymbol()),
  ];
}
