import { citationText } from "../edit";
import type { DuplicateMatchReason, PaperRecord } from "../model";
import type {
  PaperFilter,
  PapersAddLookupResult,
  PapersHostMessage,
  PaperSort,
  PapersWebviewMessage,
  PapersWebviewState,
} from "../webview-protocol";

declare function acquireVsCodeApi(): {
  postMessage(message: PapersWebviewMessage): void;
  getState(): Partial<PersistedUiState> | undefined;
  setState(state: PersistedUiState): void;
};

type PersistedUiState = {
  search: string;
  expandedKey: string | null;
};

const vscode = acquireVsCodeApi();
const restored = vscode.getState();

let hostState: PapersWebviewState = {
  status: "loading",
  bibliographyLabel: "",
  discoveredCount: 0,
  papers: [],
  errors: [],
  filter: "all",
  sort: "author",
  defaultCiteCommand: "cite",
};

let searchQuery = typeof restored?.search === "string" ? restored.search : "";
let expandedKey: string | null =
  typeof restored?.expandedKey === "string" ? restored.expandedKey : null;
let addDrawerOpen = false;
let addInputValue = "";
let addLoading = false;
let addResult: PapersAddLookupResult | null = null;
let addKeyDraft = "";

function persistUi(): void {
  vscode.setState({ search: searchQuery, expandedKey });
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(
  label: string,
  className: string,
  onClick: (event: MouseEvent) => void,
  title?: string,
): HTMLButtonElement {
  const btn = el("button", className, label);
  btn.type = "button";
  if (title) btn.title = title;
  btn.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick(event);
  });
  return btn;
}

function sortPapers(papers: readonly PaperRecord[], sort: PaperSort): PaperRecord[] {
  const copy = [...papers];
  if (sort === "year") {
    return copy.sort((a, b) =>
      b.year.localeCompare(a.year, undefined, { numeric: true })
      || a.firstAuthor.localeCompare(b.firstAuthor)
      || a.title.localeCompare(b.title));
  }
  if (sort === "cited") {
    return copy.sort((a, b) =>
      (b.uses ?? 0) - (a.uses ?? 0)
      || a.firstAuthor.localeCompare(b.firstAuthor)
      || a.title.localeCompare(b.title));
  }
  if (sort === "bib") {
    return copy.sort((a, b) => (a.bibOrder ?? a.line) - (b.bibOrder ?? b.line));
  }
  return copy.sort((a, b) =>
    a.firstAuthor.localeCompare(b.firstAuthor)
    || a.year.localeCompare(b.year, undefined, { numeric: true })
    || a.title.localeCompare(b.title));
}

function filteredPapers(): {
  visible: PaperRecord[];
  counts: { all: number; cited: number; uncited: number };
} {
  const all = hostState.papers;
  let citedCount = 0;
  for (const paper of all) {
    if ((paper.uses ?? 0) > 0) citedCount += 1;
  }
  const counts = {
    all: all.length,
    cited: citedCount,
    uncited: all.length - citedCount,
  };

  let list = all;
  if (hostState.filter === "cited") {
    list = list.filter((p) => (p.uses ?? 0) > 0);
  } else if (hostState.filter === "uncited") {
    list = list.filter((p) => (p.uses ?? 0) === 0);
  }

  const query = searchQuery.trim().toLowerCase();
  if (query) {
    list = list.filter((p) => p.haystack.includes(query));
  }

  return { visible: sortPapers(list, hostState.sort), counts };
}

function duplicateReasonLabel(reason: DuplicateMatchReason): string {
  switch (reason) {
    case "doi":
      return "Matching DOI";
    case "arxiv":
      return "Matching arXiv ID";
    case "key":
      return "Matching citation key";
    case "title-year":
      return "Matching title and year";
  }
}

function renderAddDrawer(): HTMLElement {
  const drawer = el("section", "add-drawer");

  const header = el("div", "add-drawer-header");
  header.append(
    el("span", "add-drawer-title", "Add Paper"),
    button("×", "icon-btn", () => {
      addDrawerOpen = false;
      addResult = null;
      addLoading = false;
      render();
    }, "Close"),
  );
  drawer.append(header);

  const textarea = el("textarea", "add-input");
  textarea.rows = 3;
  textarea.placeholder = "DOI, arXiv ID/URL, paper title, or paste BibTeX…";
  textarea.value = addInputValue;
  textarea.addEventListener("input", () => {
    addInputValue = textarea.value;
  });
  textarea.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      submitLookup();
    } else if (event.key === "Escape") {
      event.preventDefault();
      addDrawerOpen = false;
      render();
    }
  });
  drawer.append(textarea);

  const controls = el("div", "add-controls");
  const lookupBtn = button(
    addLoading ? "Looking up…" : "Lookup",
    "primary-btn",
    () => submitLookup(),
  );
  lookupBtn.disabled = addLoading || !addInputValue.trim();
  textarea.addEventListener("input", () => {
    lookupBtn.disabled = addLoading || !addInputValue.trim();
  });
  controls.append(lookupBtn, el("span", "hint-text", "⌘/Ctrl+Enter"));
  drawer.append(controls);

  if (addResult?.kind === "error") {
    drawer.append(el("div", "banner banner-error", addResult.message));
  } else if (addResult?.kind === "added") {
    drawer.append(el("div", "banner banner-success", `Added ${addResult.title} (${addResult.key}).`));
  } else if (addResult?.kind === "candidates") {
    const list = el("div", "candidate-list");
    list.append(el("div", "section-label", "Choose a paper"));
    for (const candidate of addResult.candidates) {
      const item = el("button", "candidate-card") as HTMLButtonElement;
      item.type = "button";
      item.append(
        el("div", "candidate-title", candidate.title),
        el(
          "div",
          "candidate-meta",
          [candidate.authors, candidate.year, candidate.venue].filter(Boolean).join(" · "),
        ),
      );
      item.addEventListener("click", () => {
        addLoading = true;
        addResult = null;
        render();
        vscode.postMessage({ type: "selectTitleCandidate", doi: candidate.doi });
      });
      list.append(item);
    }
    drawer.append(list);
  } else if (addResult?.kind === "duplicate") {
    const box = el("div", "banner banner-warn");
    box.append(
      el("div", "banner-title", `Already in Papers (${duplicateReasonLabel(addResult.reason)})`),
      el("div", "banner-body", `${addResult.paper.title} [${addResult.paper.key}]`),
    );
    const actions = el("div", "banner-actions");
    const dupPaper = addResult.paper;
    actions.append(
      button("Insert Citation", "secondary-btn", () => {
        vscode.postMessage({ type: "insertCitation", key: dupPaper.key });
      }),
      button("Open .bib", "secondary-btn", () => {
        vscode.postMessage({ type: "openEntry", key: dupPaper.key });
      }),
    );
    box.append(actions);
    drawer.append(box);
  } else if (addResult?.kind === "preview") {
    const preview = addResult.preview;
    const box = el("div", "preview-card");
    box.append(
      el("div", "preview-title", preview.title),
      el("div", "preview-meta", [preview.authors, preview.year].filter(Boolean).join(" · ")),
    );

    const keyRow = el("label", "key-row");
    keyRow.append(el("span", "key-label", "Citation key"));
    const keyInput = el("input", "key-input");
    keyInput.type = "text";
    keyInput.value = addKeyDraft || preview.key;
    keyInput.addEventListener("input", () => {
      addKeyDraft = keyInput.value;
    });
    keyRow.append(keyInput);
    box.append(keyRow);

    const bibDetails = el("details", "bib-details");
    bibDetails.append(el("summary", "", "BibTeX"));
    bibDetails.append(el("pre", "bib-code", preview.bibtex));
    box.append(bibDetails);

    const actions = el("div", "preview-actions");
    actions.append(
      button("Add & Cite", "primary-btn", () => {
        vscode.postMessage({
          type: "confirmAdd",
          bibtex: preview.bibtex,
          key: (addKeyDraft || preview.key).trim() || preview.key,
          insertAfter: true,
        });
      }),
      button("Add", "secondary-btn", () => {
        vscode.postMessage({
          type: "confirmAdd",
          bibtex: preview.bibtex,
          key: (addKeyDraft || preview.key).trim() || preview.key,
          insertAfter: false,
        });
      }),
    );
    box.append(actions);
    drawer.append(box);
  }

  return drawer;
}

function submitLookup(): void {
  const value = addInputValue.trim();
  if (!value || addLoading) return;
  addLoading = true;
  addResult = null;
  render();
  vscode.postMessage({ type: "lookupAdd", input: value });
}

function renderPaperCard(paper: PaperRecord): HTMLElement {
  const expanded = expandedKey === paper.key;
  const citeSnippet = citationText(paper.key, hostState.defaultCiteCommand);
  const card = el("article", `paper-card${expanded ? " is-expanded" : ""}`);
  card.draggable = true;
  card.tabIndex = 0;

  card.addEventListener("dragstart", (event) => {
    event.dataTransfer?.setData("text/plain", citeSnippet);
  });

  const toggleExpand = () => {
    expandedKey = expanded ? null : paper.key;
    persistUi();
    render();
  };

  card.addEventListener("click", toggleExpand);
  card.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleExpand();
    }
  });

  const top = el("div", "card-top");
  top.append(el("h3", "card-title", paper.title));
  const uses = paper.uses ?? 0;
  const usesPill = el(
    "span",
    `uses-pill${uses > 0 ? " is-cited" : ""}`,
    uses > 0 ? `${uses}×` : "0",
  );
  usesPill.title = `Cited ${uses} time${uses === 1 ? "" : "s"} in this project`;
  top.append(usesPill);
  card.append(top);

  const sub = [paper.firstAuthor || paper.authors, paper.year, paper.venue]
    .filter(Boolean)
    .join(" · ");
  if (sub) {
    card.append(el("div", "card-sub", sub));
  }

  const bottom = el("div", "card-bottom");
  const tags = el("div", "card-tags");
  tags.append(el("code", "key-chip", paper.key));
  if (paper.arxivId) tags.append(el("span", "tag-badge", "arXiv"));
  else if (paper.doi) tags.append(el("span", "tag-badge", "DOI"));

  const actions = el("div", "card-actions");
  actions.append(
    button("Cite", "action-btn is-primary", () => {
      vscode.postMessage({ type: "insertCitation", key: paper.key });
    }, `Insert ${citeSnippet}`),
    button("Copy", "action-btn", () => {
      vscode.postMessage({ type: "copyKey", key: paper.key });
    }, "Copy citation key"),
    button("Rename", "action-btn", () => {
      vscode.postMessage({ type: "renameKey", key: paper.key });
    }, `Rename citation key ${paper.key}`),
    button(".bib", "action-btn", () => {
      vscode.postMessage({ type: "openEntry", key: paper.key });
    }, `Open ${paper.path}:${paper.line}`),
  );
  if (paper.doi || paper.arxivId || paper.url) {
    actions.append(
      button("Link", "action-btn", () => {
        vscode.postMessage({ type: "openLink", key: paper.key });
      }, "Open paper link"),
    );
  }
  bottom.append(tags, actions);
  card.append(bottom);

  if (expanded) {
    const details = el("div", "card-details");
    if (paper.authors) {
      details.append(el("div", "detail-row", paper.authors));
    }
    if (paper.abstract) {
      details.append(el("p", "detail-abstract", paper.abstract));
    }
    const occs = paper.occurrences ?? [];
    if (occs.length > 0) {
      const occWrap = el("div", "occ-list");
      occWrap.append(el("div", "section-label", `In this project (${occs.length})`));
      for (const occ of occs) {
        const row = el("button", "occ-item") as HTMLButtonElement;
        row.type = "button";
        row.append(
          el("span", "occ-loc", `${occ.file}:${occ.line}`),
          el("span", "occ-snippet", occ.snippet),
        );
        row.addEventListener("click", (event) => {
          event.stopPropagation();
          vscode.postMessage({ type: "openLocation", file: occ.file, line: occ.line });
        });
        occWrap.append(row);
      }
      details.append(occWrap);
    }
    if (paper.rawBibtex) {
      const bib = el("details", "bib-details");
      bib.append(el("summary", "", "BibTeX entry"));
      bib.append(el("pre", "bib-code", paper.rawBibtex));
      bib.addEventListener("click", (event) => event.stopPropagation());
      details.append(bib);
    }
    card.append(details);
  }

  return card;
}

function renderEmptyState(
  title: string,
  description: string,
  cta?: { label: string; onClick: () => void },
): HTMLElement {
  const box = el("div", "empty-state");
  box.append(el("div", "empty-title", title), el("p", "empty-desc", description));
  if (cta) {
    box.append(button(cta.label, "primary-btn", cta.onClick));
  }
  return box;
}

function render(): void {
  const root = document.getElementById("root");
  if (!root) return;

  const { visible, counts } = filteredPapers();
  root.replaceChildren();

  const shell = el("div", "papers-shell");
  const header = el("header", "sticky-header");

  const topRow = el("div", "header-top");
  const bibLabel = hostState.bibliographyLabel || "Select bibliography";
  const bibText = hostState.folderLabel ? `${hostState.folderLabel} · ${bibLabel}` : bibLabel;
  const bibBtn = button(bibText, "bib-pill", () => {
    vscode.postMessage({ type: "selectBibliography" });
  }, "Switch project bibliography");
  topRow.append(bibBtn);

  const topActions = el("div", "header-actions");
  topActions.append(
    button("+ Add", "secondary-btn", () => {
      addDrawerOpen = !addDrawerOpen;
      if (!addDrawerOpen) addResult = null;
      render();
    }, "Add paper by DOI, arXiv, title, or BibTeX"),
    button("↻", "icon-btn", () => {
      vscode.postMessage({ type: "refresh" });
    }, "Refresh Papers"),
  );
  topRow.append(topActions);
  header.append(topRow);

  const searchWrap = el("div", "search-wrap");
  const searchInput = el("input", "search-input");
  searchInput.type = "search";
  searchInput.placeholder = "Search title, author, key, venue, DOI…";
  searchInput.value = searchQuery;
  searchInput.addEventListener("input", () => {
    searchQuery = searchInput.value;
    persistUi();
    renderListOnly();
  });
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && searchQuery) {
      event.preventDefault();
      searchQuery = "";
      persistUi();
      render();
    }
  });
  searchWrap.append(searchInput);
  header.append(searchWrap);

  const filterRow = el("div", "filter-row");
  const filterGroup = el("div", "filter-pills");
  const filters: Array<{ id: PaperFilter; label: string; count: number }> = [
    { id: "all", label: "All", count: counts.all },
    { id: "cited", label: "Cited", count: counts.cited },
    { id: "uncited", label: "Uncited", count: counts.uncited },
  ];
  for (const item of filters) {
    const active = hostState.filter === item.id;
    filterGroup.append(
      button(`${item.label} ${item.count}`, `filter-pill${active ? " is-active" : ""}`, () => {
        vscode.postMessage({ type: "setFilter", filter: item.id });
      }),
    );
  }

  const sortSelect = el("select", "sort-select");
  sortSelect.ariaLabel = "Sort papers";
  for (const option of [
    { value: "author", label: "Author" },
    { value: "year", label: "Year ↓" },
    { value: "cited", label: "Most cited" },
    { value: "bib", label: "Bib order" },
  ] as const) {
    const opt = el("option", "", option.label);
    opt.value = option.value;
    opt.selected = hostState.sort === option.value;
    sortSelect.append(opt);
  }
  sortSelect.addEventListener("change", () => {
    vscode.postMessage({ type: "setSort", sort: sortSelect.value as PaperSort });
  });
  filterRow.append(filterGroup, sortSelect);
  header.append(filterRow);
  shell.append(header);

  if (addDrawerOpen) {
    shell.append(renderAddDrawer());
  }

  for (const err of hostState.errors) {
    const banner = el("div", "banner banner-warn");
    banner.append(
      el("span", "", `BibTeX ${err.reason} at line ${err.line}${err.key ? ` (${err.key})` : ""}`),
      button(`Open line ${err.line}`, "secondary-btn", () => {
        vscode.postMessage({ type: "openEntry", line: err.line });
      }),
    );
    shell.append(banner);
  }

  const listContainer = el("main", "papers-list");
  listContainer.id = "papers-list";
  populateList(listContainer, visible);
  shell.append(listContainer);

  root.append(shell);
}

function populateList(container: HTMLElement, visible: readonly PaperRecord[]): void {
  container.replaceChildren();

  if (hostState.status === "no-workspace") {
    container.append(
      renderEmptyState("Open a workspace folder", "Open a folder containing your LaTeX project to browse its bibliography."),
    );
    return;
  }
  if (hostState.status === "no-bibliography") {
    container.append(
      renderEmptyState(
        "No bibliography selected",
        hostState.message || "Select a .bib file in this workspace to view and cite papers.",
        {
          label: "Select Bibliography",
          onClick: () => vscode.postMessage({ type: "selectBibliography" }),
        },
      ),
    );
    return;
  }
  if (hostState.status === "error" && hostState.papers.length === 0) {
    container.append(
      renderEmptyState(
        "Could not read bibliography",
        hostState.message || "Check the .bib file for syntax errors.",
        {
          label: "Select Bibliography",
          onClick: () => vscode.postMessage({ type: "selectBibliography" }),
        },
      ),
    );
    return;
  }
  if (hostState.status === "loading" && hostState.papers.length === 0) {
    container.append(el("div", "loading-note", "Scanning project bibliography…"));
    return;
  }
  if (hostState.papers.length === 0) {
    container.append(
      renderEmptyState(
        "No papers yet",
        "Add a paper by DOI, arXiv ID, title, or BibTeX.",
        {
          label: "Add Paper",
          onClick: () => {
            addDrawerOpen = true;
            render();
          },
        },
      ),
    );
    return;
  }
  if (visible.length === 0) {
    container.append(
      renderEmptyState(
        "No matching papers",
        "Try clearing your search query or switching the filter.",
        {
          label: "Reset filters",
          onClick: () => {
            searchQuery = "";
            persistUi();
            vscode.postMessage({ type: "setFilter", filter: "all" });
          },
        },
      ),
    );
    return;
  }

  for (const paper of visible) {
    container.append(renderPaperCard(paper));
  }
}

function renderListOnly(): void {
  const listContainer = document.getElementById("papers-list");
  if (!listContainer) {
    render();
    return;
  }
  const { visible } = filteredPapers();
  populateList(listContainer, visible);
}

window.addEventListener("message", (event: MessageEvent<PapersHostMessage>) => {
  const message = event.data;
  if (!message) return;
  if (message.type === "state") {
    hostState = message.state;
    render();
  } else if (message.type === "openAddDrawer") {
    addDrawerOpen = true;
    render();
    const textarea = document.querySelector<HTMLTextAreaElement>(".add-input");
    textarea?.focus();
  } else if (message.type === "addLookupResult") {
    addLoading = false;
    addResult = message.result;
    if (message.result.kind === "preview") {
      addKeyDraft = message.result.preview.key;
    } else if (message.result.kind === "added") {
      addInputValue = "";
      addKeyDraft = "";
    }
    render();
  }
});

render();
vscode.postMessage({ type: "ready" });
