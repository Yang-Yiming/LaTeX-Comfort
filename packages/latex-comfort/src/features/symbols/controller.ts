import * as vscode from "vscode";
import { searchLatexSymbols, type LatexSymbol } from "./catalog";

export const INSERT_SYMBOL_COMMAND = "latexComfort.insertSymbol";

const LATEX_LANGUAGES = new Set(["latex", "tex", "latex-expl3"]);

const GLYPH_PREVIEW: Readonly<Record<string, string>> = {
  "\\alpha": "α", "\\beta": "β", "\\gamma": "γ", "\\delta": "δ", "\\epsilon": "ε", "\\varepsilon": "ε",
  "\\zeta": "ζ", "\\eta": "η", "\\theta": "θ", "\\vartheta": "ϑ", "\\iota": "ι", "\\kappa": "κ",
  "\\lambda": "λ", "\\mu": "μ", "\\nu": "ν", "\\xi": "ξ", "\\pi": "π", "\\rho": "ρ",
  "\\sigma": "σ", "\\tau": "τ", "\\upsilon": "υ", "\\phi": "φ", "\\varphi": "φ", "\\chi": "χ",
  "\\psi": "ψ", "\\omega": "ω", "\\Gamma": "Γ", "\\Delta": "Δ", "\\Theta": "Θ", "\\Lambda": "Λ",
  "\\Xi": "Ξ", "\\Pi": "Π", "\\Sigma": "Σ", "\\Upsilon": "Υ", "\\Phi": "Φ", "\\Psi": "Ψ", "\\Omega": "Ω",
  "\\sum": "∑", "\\prod": "∏", "\\int": "∫", "\\iint": "∬", "\\oint": "∮", "\\times": "×",
  "\\div": "÷", "\\cdot": "·", "\\pm": "±", "\\mp": "∓", "\\oplus": "⊕", "\\otimes": "⊗",
  "\\leq": "≤", "\\geq": "≥", "\\neq": "≠", "\\approx": "≈", "\\equiv": "≡", "\\sim": "∼",
  "\\subset": "⊂", "\\subseteq": "⊆", "\\in": "∈", "\\notin": "∉", "\\forall": "∀", "\\exists": "∃",
  "\\to": "→", "\\rightarrow": "→", "\\leftarrow": "←", "\\Rightarrow": "⇒", "\\Leftarrow": "⇐", "\\Leftrightarrow": "⇔",
  "\\mapsto": "↦", "\\infty": "∞", "\\partial": "∂", "\\nabla": "∇", "\\emptyset": "∅", "\\ldots": "…", "\\cdots": "⋯",
};

const ARGUMENT_SNIPPETS: Readonly<Record<string, string>> = {
  "\\acute": "\\acute{${1:${TM_SELECTED_TEXT:x}}}",
  "\\bar": "\\bar{${1:${TM_SELECTED_TEXT:x}}}",
  "\\binom": "\\binom{${1:n}}{${2:k}}",
  "\\boldsymbol": "\\boldsymbol{${1:${TM_SELECTED_TEXT:x}}}",
  "\\breve": "\\breve{${1:${TM_SELECTED_TEXT:x}}}",
  "\\check": "\\check{${1:${TM_SELECTED_TEXT:x}}}",
  "\\dbinom": "\\dbinom{${1:n}}{${2:k}}",
  "\\ddot": "\\ddot{${1:${TM_SELECTED_TEXT:x}}}",
  "\\dfrac": "\\dfrac{${1:numerator}}{${2:denominator}}",
  "\\dot": "\\dot{${1:${TM_SELECTED_TEXT:x}}}",
  "\\frac": "\\frac{${1:numerator}}{${2:denominator}}",
  "\\grave": "\\grave{${1:${TM_SELECTED_TEXT:x}}}",
  "\\hat": "\\hat{${1:${TM_SELECTED_TEXT:x}}}",
  "\\mathbb": "\\mathbb{${1:${TM_SELECTED_TEXT:R}}}",
  "\\mathbf": "\\mathbf{${1:${TM_SELECTED_TEXT:v}}}",
  "\\mathcal": "\\mathcal{${1:${TM_SELECTED_TEXT:F}}}",
  "\\mathit": "\\mathit{${1:${TM_SELECTED_TEXT:text}}}",
  "\\mathrm": "\\mathrm{${1:${TM_SELECTED_TEXT:text}}}",
  "\\mathsf": "\\mathsf{${1:${TM_SELECTED_TEXT:text}}}",
  "\\mathtt": "\\mathtt{${1:${TM_SELECTED_TEXT:text}}}",
  "\\operatorname": "\\operatorname{${1:${TM_SELECTED_TEXT:name}}}",
  "\\overline": "\\overline{${1:${TM_SELECTED_TEXT:x}}}",
  "\\overset": "\\overset{${1:top}}{${2:${TM_SELECTED_TEXT:base}}}",
  "\\sqrt": "\\sqrt{${1:${TM_SELECTED_TEXT:x}}}",
  "\\stackrel": "\\stackrel{${1:top}}{${2:${TM_SELECTED_TEXT:base}}}",
  "\\tbinom": "\\tbinom{${1:n}}{${2:k}}",
  "\\text": "\\text{${1:${TM_SELECTED_TEXT:text}}}",
  "\\textbf": "\\textbf{${1:${TM_SELECTED_TEXT:text}}}",
  "\\textit": "\\textit{${1:${TM_SELECTED_TEXT:text}}}",
  "\\tfrac": "\\tfrac{${1:numerator}}{${2:denominator}}",
  "\\tilde": "\\tilde{${1:${TM_SELECTED_TEXT:x}}}",
  "\\underline": "\\underline{${1:${TM_SELECTED_TEXT:x}}}",
  "\\underset": "\\underset{${1:bottom}}{${2:${TM_SELECTED_TEXT:base}}}",
  "\\vec": "\\vec{${1:${TM_SELECTED_TEXT:v}}}",
  "\\widehat": "\\widehat{${1:${TM_SELECTED_TEXT:x}}}",
  "\\widetilde": "\\widetilde{${1:${TM_SELECTED_TEXT:x}}}",
};

function isLatexEditor(editor: vscode.TextEditor): boolean {
  return LATEX_LANGUAGES.has(editor.document.languageId)
    || /\.(?:tex|ltx)$/iu.test(editor.document.fileName);
}

function symbolItem(symbol: LatexSymbol): vscode.QuickPickItem & { symbol: LatexSymbol } {
  const glyph = GLYPH_PREVIEW[symbol.command];
  return {
    label: glyph ? `${symbol.command}  ${glyph}` : symbol.command,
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
