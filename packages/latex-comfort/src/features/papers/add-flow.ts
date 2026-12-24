import type { ResolvedReference, TitleCandidate } from "./resolver";

export type CandidateQuickPickRow = {
  label: string;
  description: string;
  detail: string;
  candidate: TitleCandidate;
};

export function candidateQuickPick(candidates: readonly TitleCandidate[]): CandidateQuickPickRow[] {
  return candidates.map((candidate) => ({
    label: candidate.title,
    description: [candidate.authors, candidate.year].filter(Boolean).join(" · "),
    detail: [candidate.venue, `https://doi.org/${candidate.doi}`].filter(Boolean).join(" · "),
    candidate,
  }));
}

export type AddConfirmationAction = "add" | "add-and-insert";

export type AddConfirmationQuickPickRow = {
  label: string;
  description: string;
  detail: string;
  action: AddConfirmationAction;
};

export function addConfirmationText(reference: Pick<ResolvedReference, "title" | "authors" | "year" | "key">): string {
  return [
    reference.title,
    [reference.authors, reference.year].filter(Boolean).join(" · "),
    `Citation key: ${reference.key}`,
  ].join("\n");
}

export function addConfirmationQuickPick(
  reference: Pick<ResolvedReference, "title" | "authors" | "year" | "key" | "doi" | "arxivId">,
  citeCommand: string,
): AddConfirmationQuickPickRow[] {
  const meta = [
    reference.title,
    [reference.authors, reference.year].filter(Boolean).join(" · "),
    reference.doi ? `DOI: ${reference.doi}` : reference.arxivId ? `arXiv: ${reference.arxivId}` : "",
  ].filter(Boolean).join(" · ");

  return [
    {
      label: "$(add) Add Paper",
      description: reference.key,
      detail: meta,
      action: "add",
    },
    {
      label: "$(quote) Add & Insert Citation",
      description: citeCommand,
      detail: meta,
      action: "add-and-insert",
    },
  ];
}
