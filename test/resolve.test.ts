import { describe, expect, it, vi } from "vitest";
import { DocsApiError, type DocsApi } from "../src/api.js";
import { fetchDoc, normalizeDocPath } from "../src/resolve.js";
import type { DocContent, DocEntry } from "../src/types.js";

const entry = (over: Partial<DocEntry> = {}): DocEntry => ({
  path: "vault/docs/secrets/kv/kv-v2",
  repo: "vault",
  docPath: "docs/secrets/kv/kv-v2",
  product: "vault",
  section: "docs",
  title: "KV v2",
  titled: true,
  kind: "doc",
  ...over,
});

describe("normalizeDocPath", () => {
  it("passes a clean path through", () => {
    expect(normalizeDocPath("vault/docs/secrets/kv/kv-v2")).toBe(
      "vault/docs/secrets/kv/kv-v2",
    );
  });

  it("strips a full developer.hashicorp.com URL", () => {
    expect(
      normalizeDocPath(
        "https://developer.hashicorp.com/nomad/docs/concepts/scheduling",
      ),
    ).toBe("nomad/docs/concepts/scheduling");
  });

  it("strips a www host and http scheme", () => {
    expect(
      normalizeDocPath("http://www.developer.hashicorp.com/vault/docs"),
    ).toBe("vault/docs");
  });

  it("strips leading and trailing slashes", () => {
    expect(normalizeDocPath("/vault/docs/")).toBe("vault/docs");
  });

  it("strips query strings and anchors", () => {
    expect(normalizeDocPath("vault/docs?foo=1#bar")).toBe("vault/docs");
    expect(normalizeDocPath("vault/docs#usage")).toBe("vault/docs");
  });

  it("strips an .html suffix", () => {
    expect(normalizeDocPath("vault/docs/index.html")).toBe("vault/docs/index");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizeDocPath("  vault/docs  ")).toBe("vault/docs");
  });
});

describe("fetchDoc", () => {
  const content = { markdownSource: "# hi" } as DocContent;

  it("fetches with the entry's docPath", async () => {
    const doc = vi.fn(async () => content);
    const api = { doc } as unknown as DocsApi;
    await fetchDoc(api, entry(), "latest");
    expect(doc).toHaveBeenCalledWith("vault", "docs/secrets/kv/kv-v2", "latest");
  });

  it("retries with a docs/ prefix on 404", async () => {
    // No covered product needs this today, but the retry is kept as a guard
    // for a product whose URLs omit the section segment the API expects.
    const doc = vi
      .fn()
      .mockRejectedValueOnce(new DocsApiError("nope", 404, "u"))
      .mockResolvedValueOnce(content);
    const api = { doc } as unknown as DocsApi;

    const sectionless = entry({
      repo: "packer",
      docPath: "guides/hcl",
      section: "guides",
    });
    await expect(fetchDoc(api, sectionless)).resolves.toBe(content);
    expect(doc).toHaveBeenNthCalledWith(2, "packer", "docs/guides/hcl", "latest");
  });

  it("does not retry a path that already starts with docs/", async () => {
    const doc = vi.fn().mockRejectedValue(new DocsApiError("nope", 404, "u"));
    const api = { doc } as unknown as DocsApi;
    await expect(fetchDoc(api, entry())).rejects.toThrow(DocsApiError);
    expect(doc).toHaveBeenCalledTimes(1);
  });

  it("does not retry on a non-404 failure", async () => {
    const doc = vi.fn().mockRejectedValue(new DocsApiError("boom", 500, "u"));
    const api = { doc } as unknown as DocsApi;
    await expect(
      fetchDoc(api, entry({ docPath: "something/else" })),
    ).rejects.toThrow("boom");
    expect(doc).toHaveBeenCalledTimes(1);
  });

  it("passes a pinned version through", async () => {
    const doc = vi.fn(async () => content);
    const api = { doc } as unknown as DocsApi;
    await fetchDoc(api, entry(), "v1.20.x");
    expect(doc).toHaveBeenCalledWith(
      "vault",
      "docs/secrets/kv/kv-v2",
      "v1.20.x",
    );
  });
});
