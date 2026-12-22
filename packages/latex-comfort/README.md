# LaTeX Comfort

Core quality-of-life improvements for LaTeX writing in VS Code.

> Works alongside **LaTeX Workshop**. LaTeX Comfort adds editing, navigation,
> status and workflow refinements while leaving build, PDF preview, SyncTeX and
> LaTeX Workshop's existing providers in place. It can also be used without it.

## Features

- Contextual bold and emphasis toggles for LaTeX selections.
- Math, environment, comment and `\iffalse` toggles through the command palette
  and the editor's **LaTeX Comfort** context menu.
- Searchable math-symbol palette.
- `/<name>` snippets for common sections, environments, figures, tables,
  citations and formatting commands.
- Live word count for the active file or selection.
- Compile-problem status bar and Quick Pick navigation for errors and warnings,
  including next/previous problem commands.
- Paste or drop images into a LaTeX editor to save them into
  `latexComfort.figures.directory` and insert a `\begin{figure}` snippet.
- Convert CSV, TSV, or Markdown tables into `booktabs` `tabular` snippets via
  **LaTeX Comfort: Paste Table as LaTeX** (clipboard) or
  **LaTeX Comfort: Import CSV/TSV Table…** (file).
- Submission Preflight (**LaTeX Comfort: Run Submission Preflight**) checking
  arXiv filename case mismatches, missing image or included assets, missing
  `.bbl` files, undefined/unused references and citations, potential anonymity
  leaks, and draft/TODO markers.
- Project-scoped Papers Webview sidebar backed by the project `.bib` file:
  inline search, `All` / `Cited` / `Uncited` filter pills, sorting (`Author`,
  `Year ↓`, `Most cited`, `Bib order`), expandable cards with citation
  occurrence jump lists, drag-and-drop citation insertion (configurable via
  `latexComfort.papers.defaultCiteCommand`), **Rename** citation key across
  `.bib` and workspace `.tex`/`.ltx` files (plus `F2` rename provider), a
  Spotlight-style quick launcher (**LaTeX Comfort: Open Papers Launcher**),
  and lenient BibTeX recovery.
- Inline Add Paper drawer (DOI, arXiv ID, title, or BibTeX) with duplicate
  detection, editable citation keys, BibTeX preview, and `Add` / `Add & Cite`,
  plus `\cite` completion, hover metadata, and Go to Definition.
- Lightweight `\ref` label completion fallback for remote `overleaf-workshop://` projects by scanning project `.tex` files for `\label{...}`.

## Overleaf Workshop

When using **Overleaf Workshop**, opening projects via **Open Project Local Replica** (`file://` workspace synced in the background) is recommended so **LaTeX Workshop** IntelliSense and VS Code global search work normally. If you open a project directly over `overleaf-workshop://`, the `\ref` fallback above provides label suggestions automatically.

## Formatting shortcuts

With a non-empty selection in a LaTeX source file:

- `Cmd+B` on macOS, `Ctrl+B` on Windows/Linux toggles `\textbf{...}`.
- `Cmd+I` on macOS, `Ctrl+I` on Windows/Linux toggles `\emph{...}`.
  Existing `\textit{...}` selections are removed too.
- Applying the same shortcut again removes the command. Surrounding
  whitespace stays outside the formatting.

Without a selection, both keys keep their normal VS Code behavior. Both
shortcuts can be disabled independently in Settings.

## Settings

- `latexComfort.keybindings.boldOnSelection` (default: `true`) — use `Cmd+B` / `Ctrl+B` to toggle `\textbf` on a LaTeX selection.
- `latexComfort.keybindings.emphasisOnSelection` (default: `true`) — use `Cmd+I` / `Ctrl+I` to toggle `\emph` or remove `\textit` on a LaTeX selection.
- `latexComfort.status.wordCount.enabled` (default: `true`) — show the live word count for the active LaTeX file or selection.
- `latexComfort.papers.bibliographyPath` (default: `""`) — workspace-folder-relative path to the bibliography used by the Papers view; leave empty to detect automatically.
- `latexComfort.papers.defaultCiteCommand` (default: `"cite"`) — default LaTeX citation command used when inserting or dragging citations (e.g. `cite`, `citep`, `citet`, `autocite`, `textcite`, `parencite`, or starred forms like `citep*`).
- `latexComfort.papers.contactEmail` (default: `""`) — optional contact email sent to Crossref and arXiv APIs for polite API usage.
- `latexComfort.figures.directory` (default: `"figures"`) — workspace-relative directory where pasted or dropped figure images are saved.
- `latexComfort.figures.width` (default: `"0.8\\linewidth"`) — default `\includegraphics` width used when pasting or dropping an image.

The package also exports the stable selection-context API used by the optional
**LaTeX Comfort AI** companion.
