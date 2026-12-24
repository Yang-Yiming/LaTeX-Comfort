# LaTeX Comfort AI

AI selection editing and ACP Agent integration for LaTeX Comfort.

Select text, run **LaTeX Comfort AI: Edit Selection…**, choose **Proofread**,
**Polish**, **Tighten**, **Academic English**, or **Rewrite…**, and review the
local word-level diff before applying it. The document is not modified until
you accept. Edge whitespace from the selection is preserved automatically, and
**LaTeX protection guardrails** hold hunks touching math, citations,
labels/refs, environments, comments, or custom LaTeX macros (controlled by
`latexComfort.ai.edit.protectCustomMacros`, default `true`) unchecked for explicit
opt-in during Proofread, Polish, and Tighten. Surrounding read-only context
lines sent to the model are configured via `latexComfort.ai.edit.contextLines`
(default `20`; `0` disables).

Run **LaTeX Comfort AI: Configure AI** to configure providers, review surfaces,
agent approval mode, and OpenCode review rules from one place:

- **VS Code Language Model** (`vscode-lm`) — uses models exposed by installed VS Code chat providers (`latexComfort.ai.providers.vscodeLm.model`).
- **DeepSeek** (`deepseek`) — official DeepSeek API (`latexComfort.ai.providers.deepseek.model`, default `deepseek-flash`).
- **OpenCode Go** (`opencode-go`) — hosted OpenCode Go subscription endpoint (`latexComfort.ai.providers.opencodeGo.model`, default `deepseek-v4.1-flash`).
- **OpenAI-compatible API** (`openai-compatible`) — OpenAI, Ollama, LM Studio, or another compatible endpoint (`latexComfort.ai.providers.openaiCompatible.*`).

API keys are stored in VS Code SecretStorage.

`latexComfort.ai.edit.reviewSurface` (or **LaTeX Comfort AI: Configure AI →
Edit Review Surface**) switches the selection diff in the stable extension
between `auto`, `inline` (native decorations + CodeLens), and `sidePanel`
(review card beside the editor). The Proposed `editorInset` surface is
available in the separate `latex-comfort-ai-experimental` build.

This extension requires the **LaTeX Comfort** core extension.

The AI extension was developed with VS Code's built-in AI features (Copilot,
chat, and inline suggestions) turned off, so it may overlap or conflict with
them in places. The core LaTeX Comfort extension does not register any AI or
chat integration and is unaffected either way.

## Agent panel

Run **LaTeX Comfort AI: Open Agent** to open the Agent beside the editor.
Choose OpenCode or Codex, pick the model exposed by the agent, and keep the
same ACP session across multiple turns. Models are loaded as soon as the panel
opens; use **Manage visible models** in the model menu to curate the selector.
Tool activity and permission requests appear inline; stopping or starting a new
thread closes the current ACP session.

Permission prompts are controlled by `latexComfort.ai.agent.approvalMode`
(also selectable from the composer's permissions picker):

- `approval-required` (default, **Ask before edits and commands**) — asks before every file edit and command, showing the proposed diff before an edit is written.
- `auto` (**Ask for risky actions**) — auto-approves routine workspace edits, but asks before shell commands, deletes, network access, and edits outside the workspace.
- `full-access` (**Never ask**) — never shows tool permission prompts.

For OpenCode, run **LaTeX Comfort AI: Configure AI → Configure OpenCode Review**
once per workspace so its `edit` permission resolves to `ask` and edits trigger
a review prompt.

Saved threads are stored locally and can be reopened from the history button.
Each completed turn records the text files it changed. Open **History → Changes**
and choose a file to inspect it in VS Code's native diff editor. When the agent
supports ACP `session/resume` or `session/load`, reopening a thread also restores
the agent-side conversation. Agent sessions listed by ACP but not saved locally
appear as remote threads and are loaded on demand.

Each turn can open all of its file diffs or restore the files it changed. Restore
is fail-closed: a file modified after the agent turn is skipped rather than
overwritten.

By default (`latexComfort.ai.agent.autoOpenDiff` is `false`), when a turn
changes files, a **`Review N change(s)`** button appears in the status bar (and
**History → Changes** also opens diffs). Set
`latexComfort.ai.agent.autoOpenDiff` to `true` to open turn diffs
automatically when the agent finishes.

Agent review opens VS Code's native diff editor (`vscode.diff`), comparing the
pre-turn checkpoint against the live workspace file, with per-hunk **Approve
change** / **Reject change** CodeLens actions plus **Approve all in this file**
and **Close review** CodeLens (and **Approve all** / **Close agent review**
status bar actions). Approving keeps the agent's text; rejecting restores that
hunk to its pre-turn content. After every hunk in a file is resolved, the next
changed file opens automatically; closing the review stops the queue. Files
modified after the agent turn are skipped so later user edits are never treated
as agent changes.

The panel uses your locally installed and authenticated CLI agents. OpenCode is
started with `opencode acp`; Codex uses `codex-acp` and the configured Codex
CLI. Paths and default models are available under `latexComfort.ai.agent.opencode.*`
and `latexComfort.ai.agent.codex.*`.
