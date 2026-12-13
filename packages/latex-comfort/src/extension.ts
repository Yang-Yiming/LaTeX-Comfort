import type * as vscode from "vscode";
import { createCoreApi, type LatexComfortApi } from "./api";
import { CompileProblemsController } from "./features/compile-problems/controller";
import { FigurePasteController } from "./features/figures/controller";
import { registerInlineFormattingCommands } from "./features/formatting/controller";
import { PapersController } from "./features/papers/controller";
import { registerPreflightCommands } from "./features/preflight/controller";
import { RefFallbackController } from "./features/refs/controller";
import { WordCountStatusController } from "./features/status/controller";
import { registerSymbolCommands } from "./features/symbols/controller";
import { registerTableCommands } from "./features/tables/controller";

export function activate(context: vscode.ExtensionContext): LatexComfortApi {
  const compileProblems = new CompileProblemsController();
  const figures = new FigurePasteController();
  const papers = new PapersController(context.extensionUri, context.workspaceState);
  const refFallback = new RefFallbackController();
  const wordCount = new WordCountStatusController();
  context.subscriptions.push(
    ...compileProblems.start(),
    ...figures.start(),
    ...papers.start(),
    ...refFallback.start(),
    ...wordCount.start(),
    ...registerInlineFormattingCommands(),
    ...registerSymbolCommands(),
    ...registerTableCommands(),
    ...registerPreflightCommands(),
  );
  return createCoreApi();
}

export function deactivate(): void {}
