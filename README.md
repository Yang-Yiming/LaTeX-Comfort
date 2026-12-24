# LaTeX Comfort

Quality-of-life improvements for LaTeX writing in VS Code.

LaTeX Comfort is designed to work alongside **LaTeX Workshop**: build, PDF preview, SyncTeX and LaTeX Workshop's existing providers stay in place. LaTeX Comfort remains usable without LaTeX Workshop.

This repository contains four extension packages (plus an internal `@latex-comfort/shared` package at `packages/shared`):

- **LaTeX Comfort** (`packages/latex-comfort`) — core LaTeX writing utilities, project-scoped Papers view, figure paste/drop, table conversion, and Submission Preflight.
- **LaTeX Comfort AI** (`packages/latex-comfort-ai`) — optional AI selection editing and ACP Agent panel.
- **LaTeX Comfort AI Experimental** (`packages/latex-comfort-ai-experimental`) — local-install AI build enabling VS Code's Proposed `editorInsets` review card.
- **LaTeX Comfort Bundle** (`packages/latex-comfort-bundle`) — extension pack that installs both `latex-comfort` and `latex-comfort-ai`.

## Core features

Beyond contextual formatting toggles, math/environment commands, snippets, live word count, and compile-problem navigation, the core extension includes:

- **Papers view** — a project-scoped bibliography sidebar backed by your `.bib` file: inline search, filter pills, sorting, expandable paper cards with citation jump lists, drag-and-drop `\cite{key}` insertion, and adding papers by DOI, arXiv ID, title, or BibTeX. See `docs/paper-basics.md`.
- **Image paste & drop** — paste or drop an image into a LaTeX editor to save it into `latexComfort.figures.directory` (default `figures`) and insert a `\begin{figure}` snippet sized with `latexComfort.figures.width` (default `0.8\linewidth`).
- **Table conversion** — **LaTeX Comfort: Paste Table as LaTeX** and **LaTeX Comfort: Import CSV/TSV Table…** convert CSV, TSV, or Markdown tables into `booktabs` `tabular` snippets.
- **Submission Preflight** — **LaTeX Comfort: Run Submission Preflight** scans the workspace for arXiv filename case mismatches, missing image or `\input`/`\include` assets, missing `.bbl` files, undefined or unused `\ref` labels and citations, potential anonymity leaks (`\thanks`, Acknowledgements, GitHub/GitLab URLs), and draft/TODO markers (`TODO`/`FIXME`/`XXX`, `\todo`, `\textcolor{red}`).

## Overleaf Workshop

When using **Overleaf Workshop**, opening projects with **Open Project Local Replica** (`file://` workspace synced in the background) is strongly recommended so **LaTeX Workshop** IntelliSense, VS Code global search, and **LaTeX Comfort AI**'s Agent panel all work seamlessly.

If you open a project directly over `overleaf-workshop://`, **LaTeX Comfort** includes a lightweight `\ref` label completion fallback that scans project `.tex` files for `\label{...}`.

## AI features

The AI extension currently includes:

- **Selection editing** — select text and run **LaTeX Comfort AI: Edit Selection…** (`Cmd+Alt+K` on macOS, `Ctrl+Alt+K` elsewhere), choose **Proofread**, **Polish**, **Tighten**, **Academic English**, or **Rewrite…**, then review a word-level diff and accept or discard individual changes. The document is not modified until you accept. Leading/trailing selection whitespace is preserved automatically, surrounding read-only context is configurable via `latexComfort.ai.edit.contextLines` (default `20`; `0` disables), and **LaTeX protection guardrails** hold hunks that touch math, citations, labels/refs, environments, comments, or custom macros (`latexComfort.ai.edit.protectCustomMacros`, default `true`) unchecked for explicit opt-in during Proofread, Polish, and Tighten.
- **Review surfaces** — `latexComfort.ai.edit.reviewSurface` (or **LaTeX Comfort AI: Configure AI → Edit Review Surface**) switches the selection diff in stable `latex-comfort-ai` between `auto`, `inline` (native decorations + CodeLens), and `sidePanel` (review card beside the editor). The `editorInset` surface is available in `latex-comfort-ai-experimental` only. See `docs/review-surfaces.md`.
- **Unified AI setup & providers** — **LaTeX Comfort AI: Configure AI** provides a single setup hub for selection edit providers, review surface, agent approval mode, OpenCode review setup, and settings. Four built-in edit providers are supported under `latexComfort.ai.providers.*`: **VS Code Language Model** (`vscode-lm`), **DeepSeek** (`deepseek`), **OpenCode Go** (`opencode-go`), and **OpenAI-compatible API** (`openai-compatible`, such as OpenAI, Ollama, or LM Studio). API keys are stored in VS Code SecretStorage.
- **Agent panel** — **LaTeX Comfort AI: Open Agent** talks to a locally installed OpenCode or Codex agent over ACP: model selection (with **Manage visible models** curation), inline tool activity and permission requests, saved thread history, remote sessions, per-turn native diff reviews (via the **`Review N change(s)`** status bar button by default, or automatically when `latexComfort.ai.agent.autoOpenDiff` is enabled), and fail-closed restore of the files a turn changed.
- **Agent approvals** — `latexComfort.ai.agent.approvalMode` (and the composer's permissions picker) offers **Ask before edits and commands** (`approval-required`, default), **Ask for risky actions** (`auto`), and **Never ask** (`full-access`). The default mode shows the proposed diff before an edit is written. For OpenCode, run **LaTeX Comfort AI: Configure AI → Configure OpenCode Review** once per workspace so its `edit` permission resolves to `ask`.

The AI extension was developed with VS Code's built-in AI features (Copilot, chat, and inline suggestions) turned off. It may therefore overlap or conflict with them in places, such as how editor decorations, inline review widgets, or chat-style panels are presented.

The core **LaTeX Comfort** extension does not register any AI or chat integration, so it neither depends on nor conflicts with VS Code's built-in AI features whether they are enabled or disabled.

## Development & Build

```bash
pnpm install
pnpm test
pnpm typecheck
pnpm build
```

Common `Makefile` targets:

- `make check` — run `pnpm typecheck` and `pnpm test` (notice checks + unit tests).
- `make build` — build all extensions and webviews (`pnpm build`).
- `make package` — build and package all VSIX files (`make package-core`, `make package-stable`, `make package-experimental`).
- `make install` — build, package, and install core + AI extension (`AI_VARIANT=experimental` by default). Use `make install-stable` or `make install-experimental` to pick a specific AI variant.

Configurable `Makefile` variables: `CODE` (default `code`), `VERSION` (default `0.1.0`), and `AI_VARIANT` (`experimental` or `stable`, default `experimental`).

Build outputs:

- `packages/latex-comfort/dist/extension.js`
- `packages/latex-comfort/dist/papers-webview.js`
- `packages/latex-comfort/dist/papers-webview.css`
- `packages/latex-comfort-ai/dist/extension.js`
- `packages/latex-comfort-ai/dist/webview/`
- `packages/latex-comfort-ai-experimental/dist/` (`extension.js` and `webview/`)

To run locally, install both `latex-comfort` and `latex-comfort-ai` (or `latex-comfort-ai-experimental`) as development extensions. The AI extensions declare a dependency on the core extension.

## AI provider

Open the command palette and run **LaTeX Comfort AI: Configure Provider**.

Supported built-in providers:

- **VS Code Language Model** (`vscode-lm`) — uses models exposed by VS Code chat providers.
- **DeepSeek** (`deepseek`) — official DeepSeek API (default model `deepseek-flash`).
- **OpenCode Go** (`opencode-go`) — OpenCode subscription endpoint (default model `deepseek-v4.1-flash`).
- **OpenAI-compatible API** (`openai-compatible`) — OpenAI, Ollama, LM Studio, or another compatible endpoint.

API keys are stored in VS Code SecretStorage and are never written to settings or project files.

## Keyboard shortcut

- macOS: `Cmd+Alt+K`
- Windows/Linux: `Ctrl+Alt+K`

The command is also available from the editor context menu and command palette.
