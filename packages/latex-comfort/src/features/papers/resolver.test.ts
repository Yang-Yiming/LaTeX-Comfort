import { describe, expect, it } from "vitest";
import { detectReferenceInput, resolveReference, searchTitleCandidates, type ResolverCache } from "./resolver";

const signal = new AbortController().signal;

describe("reference input detection", () => {
  it("detects DOI, arXiv, BibTeX and title inputs", () => {
    expect(detectReferenceInput("https://doi.org/10.1038/nature14539")).toBe("doi");
    expect(detectReferenceInput("doi:10.1038/nature14539")).toBe("doi");
    expect(detectReferenceInput("arXiv:1706.03762v7")).toBe("arxiv");
    expect(detectReferenceInput("https://arxiv.org/abs/1706.03762")).toBe("arxiv");
    expect(detectReferenceInput("@article{x, title={X}}")).toBe("bibtex");
    expect(detectReferenceInput("Attention Is All You Need")).toBe("title");
  });
});

describe("reference resolution", () => {
  it("maps a DOI to one normalized record and sends the polite-pool email", async () => {
    let requested = "";
    const fetch = async (input: string | URL | Request) => {
      requested = String(input);
      return new Response([
        "@article{vaswani2017attention,",
        "  title={Attention Is All You Need},",
        "  author={Vaswani, Ashish and Shazeer, Noam},",
        "  year={2017},",
        "  doi={10.48550/arXiv.1706.03762},",
        "  url={https://arxiv.org/abs/1706.03762}",
        "}",
        "",
      ].join("\n"), { status: 200 });
    };

    const result = await resolveReference("10.48550/arXiv.1706.03762", { fetch, contactEmail: "author@example.com", signal });

    expect(requested).toContain("api.crossref.org/works/10.48550%2Farxiv.1706.03762/transform/application/x-bibtex");
    expect(requested).toContain("mailto=author%40example.com");
    expect(result).toMatchObject({
      kind: "doi",
      key: "vaswani2017attention",
      title: "Attention Is All You Need",
      year: "2017",
      doi: "10.48550/arxiv.1706.03762",
      arxivId: "1706.03762",
      url: "https://arxiv.org/abs/1706.03762",
    });
  });

  it("maps an arXiv Atom result to a misc entry", async () => {
    const atom = `<?xml version="1.0"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <id>http://arxiv.org/abs/1706.03762v7</id>
          <updated>2023-08-02T00:00:00Z</updated>
          <published>2017-06-12T00:00:00Z</published>
          <title>Attention Is All You Need</title>
          <summary>Transformer paper.</summary>
          <author><name>Ashish Vaswani</name></author>
          <author><name>Noam Shazeer</name></author>
        </entry>
      </feed>`;
    const result = await resolveReference("1706.03762v7", {
      fetch: async () => new Response(atom, { status: 200 }),
      signal,
    });

    expect(result).toMatchObject({
      kind: "arxiv",
      key: "vaswani2017attention",
      title: "Attention Is All You Need",
      authors: "Ashish Vaswani and Noam Shazeer",
      year: "2017",
      arxivId: "1706.03762",
      url: "https://arxiv.org/abs/1706.03762",
    });
    expect(result.bibtex).toContain("archivePrefix = {arXiv}");
  });

  it("returns title candidates from Crossref", async () => {
    const payload = {
      message: {
        items: [
          {
            DOI: "10.1/right",
            title: ["Attention Is All You Need"],
            author: [{ given: "Ashish", family: "Vaswani" }],
            published: { "date-parts": [[2017]] },
            "container-title": ["NeurIPS"],
          },
        ],
      },
    };
    const candidates = await searchTitleCandidates("Attention Is All You Need", {
      fetch: async () => new Response(JSON.stringify(payload), { status: 200 }),
      signal,
    });

    expect(candidates).toEqual([{
      doi: "10.1/right",
      title: "Attention Is All You Need",
      authors: "Ashish Vaswani",
      year: "2017",
      venue: "NeurIPS",
    }]);
  });

  it("reports rate limits without writing a record", async () => {
    await expect(resolveReference("10.1/x", {
      fetch: async () => new Response("slow down", { status: 429 }),
      signal,
    })).rejects.toThrow(/rate limit/i);
  });

  it("keeps direct BibTeX input without a network request", async () => {
    let called = false;
    const result = await resolveReference("@misc{x, title={Manual Entry}, author={Ada Lovelace}, year={2024}}", {
      fetch: async () => { called = true; return new Response(""); },
      signal,
    });

    expect(called).toBe(false);
    expect(result).toMatchObject({ kind: "bibtex", key: "x", title: "Manual Entry", year: "2024" });
  });

  it("reports malformed title-search JSON", async () => {
    await expect(searchTitleCandidates("A Paper", {
      fetch: async () => new Response("not json", { status: 200 }),
      signal,
    })).rejects.toThrow(/malformed JSON/i);
  });

  it("reports an empty arXiv result", async () => {
    await expect(resolveReference("1706.03762", {
      fetch: async () => new Response("<feed></feed>", { status: 200 }),
      signal,
    })).rejects.toThrow(/did not find/i);
  });

  it("escapes LaTeX-sensitive characters in generated arXiv BibTeX", async () => {
    const atom = `<feed><entry><id>http://arxiv.org/abs/2401.00001</id><published>2024-01-01T00:00:00Z</published><title>Pixels &amp; Words: 100% Coverage</title><author><name>Ada Lovelace</name></author></entry></feed>`;
    const result = await resolveReference("2401.00001", {
      fetch: async () => new Response(atom, { status: 200 }),
      signal,
    });

    expect(result.bibtex).toContain("Pixels \\& Words: 100\\% Coverage");
  });

  it("detects commented BibTeX, arXiv html URLs, and falls back on DataCite arXiv 404", async () => {
    expect(detectReferenceInput("% exported\n@article{key, title={T}}")).toBe("bibtex");
    expect(detectReferenceInput("https://arxiv.org/html/2401.12345v2")).toBe("arxiv");
    expect(detectReferenceInput("10.48550/arXiv.1706.03762")).toBe("doi");

    const errorFeed = `<feed><entry><id>https://arxiv.org/api/errors#incorrect_id_format</id><title>Error</title></entry></feed>`;
    await expect(resolveReference("10.48550/arXiv.1706.03762", {
      fetch: async (input) => String(input).includes("crossref.org")
        ? new Response("", { status: 404 })
        : new Response(errorFeed, { status: 200 }),
      signal,
    })).rejects.toThrow(/did not find/i);
  });

  it("escapes braces and dollar signs in generated arXiv BibTeX", async () => {
    const atom = `<feed><entry><id>http://arxiv.org/abs/2401.00001</id><published>2024-01-01T00:00:00Z</published><title>Pixels &amp; {Unbalanced} $100 Coverage</title><author><name>Ada Lovelace</name></author></entry></feed>`;
    const result = await resolveReference("2401.00001", {
      fetch: async () => new Response(atom, { status: 200 }),
      signal,
    });

    expect(result.bibtex).toContain("Pixels \\& \\{Unbalanced\\} \\$100 Coverage");
  });

  it("sends User-Agent without mailto query param for arXiv API", async () => {
    let requested = "";
    let userAgent = "";
    const atom = `<feed><entry><id>http://arxiv.org/abs/2401.00002</id><published>2024-01-02T00:00:00Z</published><title>Header Test</title><author><name>Ada Lovelace</name></author></entry></feed>`;
    await resolveReference("2401.00002", {
      contactEmail: "author@example.com",
      fetch: async (input, init) => {
        requested = String(input);
        userAgent = new Headers(init?.headers).get("User-Agent") ?? "";
        return new Response(atom, { status: 200 });
      },
      signal,
    });

    expect(requested).toBe("https://export.arxiv.org/api/query?id_list=2401.00002");
    expect(requested).not.toContain("mailto=");
    expect(userAgent).toBe("LaTeX-Comfort (mailto:author@example.com)");
  });

  it("falls back to arxiv.org/bibtex when export.arxiv.org returns 429", async () => {
    const calls: string[] = [];
    const bibtex = [
      "@misc{lovelace2024fallback,",
      "  title={Fallback Success},",
      "  author={Ada Lovelace},",
      "  year={2024},",
      "  eprint={2401.00003},",
      "  archivePrefix={arXiv}",
      "}",
      "",
    ].join("\n");

    const result = await resolveReference("2401.00003", {
      fetch: async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("export.arxiv.org")) return new Response("too many", { status: 429 });
        return new Response(bibtex, { status: 200 });
      },
      signal,
    });

    expect(calls).toEqual([
      "https://export.arxiv.org/api/query?id_list=2401.00003",
      "https://arxiv.org/bibtex/2401.00003",
    ]);
    expect(result).toMatchObject({
      kind: "arxiv",
      title: "Fallback Success",
      arxivId: "2401.00003",
      url: "https://arxiv.org/abs/2401.00003",
    });
  });

  it("falls back to DataCite when both arXiv endpoints return 429", async () => {
    const calls: string[] = [];
    const bibtex = [
      "@misc{datacite2024,",
      "  title={DataCite Fallback},",
      "  author={Grace Hopper},",
      "  year={2024},",
      "  doi={10.48550/arXiv.2401.00004}",
      "}",
      "",
    ].join("\n");

    const result = await resolveReference("2401.00004", {
      fetch: async (input) => {
        const url = String(input);
        calls.push(url);
        if (url.includes("api.datacite.org")) return new Response(bibtex, { status: 200 });
        return new Response("too many", { status: 429 });
      },
      signal,
    });

    expect(calls).toEqual([
      "https://export.arxiv.org/api/query?id_list=2401.00004",
      "https://arxiv.org/bibtex/2401.00004",
      "https://api.datacite.org/dois/application/x-bibtex/10.48550%2FarXiv.2401.00004",
    ]);
    expect(result).toMatchObject({
      kind: "arxiv",
      title: "DataCite Fallback",
      arxivId: "2401.00004",
      doi: "10.48550/arxiv.2401.00004",
    });
  });

  it("surfaces Retry-After when all arXiv sources return 429", async () => {
    await expect(resolveReference("2401.00005", {
      fetch: async () => new Response("slow down", { status: 429, headers: { "Retry-After": "42" } }),
      signal,
    })).rejects.toThrow(/Try again in 42s/i);
  });

  it("reuses cached arXiv results until TTL expires", async () => {
    let calls = 0;
    let now = 1_000;
    const cache: ResolverCache = new Map();
    const atom = `<feed><entry><id>http://arxiv.org/abs/2401.00006</id><published>2024-01-06T00:00:00Z</published><title>Cached Paper</title><author><name>Ada Lovelace</name></author></entry></feed>`;
    const fetch = async () => {
      calls += 1;
      return new Response(atom, { status: 200 });
    };

    const first = await resolveReference("2401.00006", { fetch, signal, cache, now: () => now });
    const second = await resolveReference("2401.00006v2", { fetch, signal, cache, now: () => now + 60_000 });
    expect(first.title).toBe("Cached Paper");
    expect(second.title).toBe("Cached Paper");
    expect(calls).toBe(1);

    // After TTL expires (15m), fetches again.
    now += 16 * 60 * 1000;
    await resolveReference("2401.00006", { fetch, signal, cache, now: () => now });
    expect(calls).toBe(2);
  });
});
