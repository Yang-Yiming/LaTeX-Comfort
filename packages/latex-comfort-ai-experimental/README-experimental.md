# LaTeX Comfort AI Experimental

Experimental build of LaTeX Comfort AI for trying the Proposed `editorInsets` review card.

This build uses `enabledApiProposals: ["editorInsets"]` and cannot be published to the Visual Studio Marketplace. It is intended for local installation with a different extension id from the stable build.

Use `latexComfort.ai.edit.reviewSurface` (or **LaTeX Comfort AI: Configure AI → Edit Review Surface**) to choose between `auto`, `inline`, `editorInset`, and `sidePanel`. The experimental build falls back to native inline review when the Proposed API is unavailable.

**LaTeX Comfort AI: Edit Selection…** includes five presets (**Proofread**, **Polish**, **Tighten**, **Academic English**, and **Rewrite…**), edge-whitespace preservation, configurable surrounding context (`latexComfort.ai.edit.contextLines`, default `20`; `0` disables), and **LaTeX protection guardrails** that hold hunks touching math, citations, labels/refs, environments, comments, or custom macros (`latexComfort.ai.edit.protectCustomMacros`, default `true`) unchecked for explicit opt-in during Proofread, Polish, and Tighten. **LaTeX Comfort AI: Configure AI** supports four built-in providers under `latexComfort.ai.providers.*`: **VS Code Language Model** (`vscode-lm`), **DeepSeek** (`deepseek`, default `deepseek-flash`), **OpenCode Go** (`opencode-go`, default `deepseek-v4.1-flash`), and **OpenAI-compatible API** (`openai-compatible`).

Run **LaTeX Comfort AI: Open Agent** to try the ACP Agent panel with OpenCode
or Codex. The panel uses whichever local CLI agent you have installed and
authenticated, and keeps one ACP session alive across multiple turns. Models
load before the first prompt; choose one from the compact model menu in the
composer. Images and files can be pasted, dropped, or picked with the **+**
button; the panel only offers content types the connected agent advertises.
Type `@` in the composer to search workspace files with VS Code's
`workspace.findFiles`.

Tool permissions follow `latexComfort.ai.agent.approvalMode` (`approval-required`
by default, plus `auto` and `full-access`). For OpenCode, run **LaTeX Comfort AI:
Configure AI → Configure OpenCode Review** once per workspace so its `edit`
permission resolves to `ask`.

The history button keeps saved threads and records the files changed by each
turn. Open a changed file from **History → Changes** to review it in VS Code's
native diff editor. Threads resume through ACP when the CLI supports session
resume or load, and ACP-only sessions appear in history as remote threads.

A turn can open all changed file diffs or restore its files. Files edited after
the agent turn are skipped instead of overwritten.

Agent replies render as Markdown, including headings, lists, tables, links and
fenced code blocks. By default (`latexComfort.ai.agent.autoOpenDiff` is
`false`), a completed turn with file changes shows a **`Review N change(s)`**
button in the status bar (and **History → Changes** opens diffs); enable
`autoOpenDiff` to open diffs automatically. Review opens VS Code's native diff
editor (`vscode.diff`, comparing the pre-turn checkpoint against the live file)
with per-hunk **Approve change** / **Reject change**, **Approve all in this
file**, and **Close review** CodeLens actions plus **Approve all** and **Close
agent review** status bar actions. Review advances through every changed file
in order; closing it stops the queue. If a file changed after the turn, its
automatic review is skipped so later user edits are never treated as agent
changes.
