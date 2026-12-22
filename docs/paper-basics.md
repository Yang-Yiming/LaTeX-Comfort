# Paper Basics

LaTeX Comfort's Papers view is a project-scoped bibliography explorer. It reads the project's BibTeX file and keeps that file as the source of truth; it does not create a separate paper database.

## What it does

- Displays the entries from the project's primary `.bib` file in a Papers Webview sidebar.
- Filters entries live with an inline search bar matching title, author, citation key, venue, year, DOI, arXiv ID, or URL.
- Provides filter pills (`All`, `Cited`, `Uncited`) with live counts and a sort selector (`Author`, `Year ↓`, `Most cited`, `Bib order`).
- Renders expandable paper cards with quick actions (`Cite`, `Copy`, `Rename`, `.bib`, `Link`) plus full authors, abstract, a clickable citation occurrence jump list (`In this project`) across workspace `.tex` and `.ltx` files, and collapsible raw BibTeX.
- Opens a keyboard-first Spotlight-style **Papers Launcher** (**LaTeX Comfort: Open Papers Launcher**) to filter, sort, jump to citations, quick-add papers, or insert citations without opening the sidebar.
- Supports atomic workspace-wide citation key renaming (**LaTeX Comfort: Rename Citation Key**, card **Rename** button, or `F2` on a known `\cite{...}` key) across `.bib` and `.tex`/`.ltx` files.
- Supports drag-and-drop citation insertion using `latexComfort.papers.defaultCiteCommand` (default `cite`).
- Includes an inline **Add Paper** drawer accepting a DOI, DOI URL, arXiv ID/URL, paper title, or BibTeX entry — with a Crossref title candidate picker, duplicate warning banner (matching DOI, arXiv ID, citation key, or title/year with `Insert Citation` / `Open .bib` actions), editable citation key, collapsible BibTeX preview, and `Add` / `Add & Cite` buttons. Falls back to VS Code's InputBox/QuickPick flow when the Papers view has not been opened.
- Recovers leniently from BibTeX syntax errors, surfacing `Open line N` warning banners while keeping valid entries usable.
- Completes citation keys while typing common `\cite`-family commands.
- Shows paper metadata when hovering a citation key.
- Jumps from a citation key to its `.bib` entry with Go to Definition.
- Inserts `\cite{key}` at the caret or over the active selection, opens bibliography entries at their source line, copies citation keys, and opens DOI, arXiv, and URL targets in the browser.
- Preserves the existing bibliography and appends new entries through VS Code's undoable edit API.

## Finding the bibliography

Papers chooses the primary bibliography in this order:

1. `latexComfort.papers.bibliographyPath`.
2. `\bibliography{...}` or `\addbibresource{...}` in the active LaTeX document.
3. The previously selected bibliography while the workspace stays open.
4. The only `.bib` file in the workspace.

If more than one `.bib` file exists and none is named, run **LaTeX Comfort: Select Bibliography**.

In a multi-root workspace, Papers follows the workspace folder of the active editor. **Select Bibliography** lists `.bib` files from every root and saves the choice in `WorkspaceFolder` settings (`latexComfort.papers.bibliographyPath`) for `file://` workspaces, or in per-folder `workspaceState` for virtual workspaces (such as `overleaf-workshop://`) or when folder settings cannot be written.

## Commands

- **LaTeX Comfort: Open Papers Launcher**
- **LaTeX Comfort: Add Paper…**
- **LaTeX Comfort: Search Papers**
- **LaTeX Comfort: Filter Papers**
- **LaTeX Comfort: Insert Citation**
- **LaTeX Comfort: Open Bibliography Entry**
- **LaTeX Comfort: Copy Citation Key**
- **LaTeX Comfort: Rename Citation Key**
- **LaTeX Comfort: Open Paper Link**
- **LaTeX Comfort: Refresh Papers**
- **LaTeX Comfort: Select Bibliography**

## Settings

```json
"latexComfort.papers.bibliographyPath": "",
"latexComfort.papers.defaultCiteCommand": "cite",
"latexComfort.papers.contactEmail": ""
```

`bibliographyPath` is workspace-folder-relative. `defaultCiteCommand` sets the citation command used when inserting or dragging citations (leading `\` optional; starred forms such as `citep*` are supported). `contactEmail` is optional and is sent to Crossref and arXiv for polite API usage.

## Current limits

Current limits:

- full-text downloads or a PDF/Markdown reader;
- paper notes;
- Zotero database browsing;
- linked-library synchronization;
- deeper bibliography auditing (basic undefined-citation and uncited-entry checks are available in **LaTeX Comfort: Run Submission Preflight**);
- visual BibTeX editing;
- cross-workspace/global libraries.
