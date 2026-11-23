import { describe, expect, it } from "vitest";
import { buildCatalog } from "../src/catalog.js";
import { DocSearch, docUrl, tokenizePath } from "../src/search.js";
import type { DocsApi } from "../src/api.js";
import type { Catalog } from "../src/types.js";
import { MANIFEST } from "./fixtures.js";

async function fixtureCatalog(): Promise<Catalog> {
  return buildCatalog({
    api: {
      allDocsPaths: async () => MANIFEST,
      navData: async () => [],
    } as unknown as DocsApi,
    skipTitles: true,
  });
}

describe("tokenizePath", () => {
  it("splits on path and word separators", () => {
    expect(tokenizePath("vault/docs/secrets/kv/kv-v2")).toContain("secrets");
    expect(tokenizePath("vault/docs/secrets/kv/kv-v2")).toContain("kv");
  });

  it("splits digits off letters so kv-v2 also yields v and 2", () => {
    const tokens = tokenizePath("kv-v2");
    expect(tokens).toContain("v2");
    expect(tokens).toContain("2");
  });
});

describe("docUrl", () => {
  it("builds a developer.hashicorp.com URL", () => {
    expect(docUrl("vault/docs/secrets/kv/kv-v2")).toBe(
      "https://developer.hashicorp.com/vault/docs/secrets/kv/kv-v2",
    );
  });
});

describe("DocSearch", () => {
  it("finds a page by path words", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const hits = search.search("kv v2");
    expect(hits.map((h) => h.path)).toContain("vault/docs/secrets/kv/kv-v2");
  });

  it("filters by product", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const hits = search.search("create", { product: "consul" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.product === "consul")).toBe(true);
  });

  it("filters by kind", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const hits = search.search("kv v2", { kind: "api" });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.kind === "api")).toBe(true);
    expect(hits.map((h) => h.path)).toContain("vault/api-docs/secret/kv/kv-v2");
  });

  it("treats kind 'all' as no filter", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const kinds = new Set(
      search.search("kv v2", { kind: "all" }).map((h) => h.kind),
    );
    expect(kinds.size).toBeGreaterThan(1);
  });

  it("respects limit", async () => {
    const search = new DocSearch(await fixtureCatalog());
    expect(search.search("docs", { limit: 2 }).length).toBeLessThanOrEqual(2);
  });

  it("returns nothing for a query matching no term", async () => {
    const search = new DocSearch(await fixtureCatalog());
    expect(search.search("qqqqqqqzzz")).toHaveLength(0);
  });

  it("prefers the named product when the query names one", async () => {
    const search = new DocSearch(await fixtureCatalog());
    // "logs" appears only under the vault URL prefix here; naming vault
    // should keep it on top rather than letting another product's page win.
    const hits = search.search("vault logs");
    expect(hits[0]?.product).toBe("vault");
  });

  it("exposes products and per-product counts", async () => {
    const search = new DocSearch(await fixtureCatalog());
    expect(Object.keys(search.products)).toContain("vault");
    expect(search.countFor("vault")).toBe(3);
    expect(search.countFor("vault", "docs")).toBe(1);
  });

  it("resolves the repo backing a product section", async () => {
    const search = new DocSearch(await fixtureCatalog());
    expect(search.repoFor("vault", "cloud")).toBe("vault-hcp");
    expect(search.repoFor("vault", "docs")).toBe("vault");
    expect(search.repoFor("terraform", "plugin")).toBe(
      "terraform-plugin-framework",
    );
  });

  it("lists pages in a product section", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const paths = search.pathsIn("vault", "api-docs").map((e) => e.path);
    expect(paths).toEqual(["vault/api-docs/secret/kv/kv-v2"]);
  });

  it("looks up an entry by exact path", async () => {
    const search = new DocSearch(await fixtureCatalog());
    expect(search.entry("vault/docs/secrets/kv/kv-v2")?.repo).toBe("vault");
    expect(search.entry("nope/nope")).toBeUndefined();
  });

  it("suggests near matches for a wrong path", async () => {
    const search = new DocSearch(await fixtureCatalog());
    const suggestions = search.suggest("vault/docs/secrets/kv/kvv2");
    expect(suggestions.length).toBeGreaterThan(0);
    expect(suggestions.map((s) => s.path)).toContain(
      "vault/docs/secrets/kv/kv-v2",
    );
  });
});
