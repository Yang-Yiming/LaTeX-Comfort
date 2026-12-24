import { describe, expect, it } from "vitest";
import { addConfirmationQuickPick, addConfirmationText, candidateQuickPick } from "./add-flow";

describe("Add Paper presentation", () => {
  it("shows title, authors, year and DOI in candidate rows", () => {
    const [item] = candidateQuickPick([{
      title: "A Paper",
      authors: "Ada Lovelace",
      year: "2024",
      doi: "10.1/x",
      venue: "ICML",
    }]);

    expect(item).toMatchObject({
      label: "A Paper",
      description: "Ada Lovelace · 2024",
      detail: "ICML · https://doi.org/10.1/x",
    });
  });

  it("describes the record before writing", () => {
    expect(addConfirmationText({
      title: "A Paper",
      authors: "Ada Lovelace",
      year: "2024",
      key: "lovelace2024paper",
    })).toBe("A Paper\nAda Lovelace · 2024\nCitation key: lovelace2024paper");
  });

  it("builds QuickPick confirmation rows for Add and Add & Insert", () => {
    const rows = addConfirmationQuickPick({
      title: "Attention Is All You Need",
      authors: "Vaswani et al.",
      year: "2017",
      key: "vaswani2017attention",
      arxivId: "1706.03762",
    }, "\\cite{vaswani2017attention}");

    expect(rows).toEqual([
      {
        label: "$(add) Add Paper",
        description: "vaswani2017attention",
        detail: "Attention Is All You Need · Vaswani et al. · 2017 · arXiv: 1706.03762",
        action: "add",
      },
      {
        label: "$(quote) Add & Insert Citation",
        description: "\\cite{vaswani2017attention}",
        detail: "Attention Is All You Need · Vaswani et al. · 2017 · arXiv: 1706.03762",
        action: "add-and-insert",
      },
    ]);
  });
});
