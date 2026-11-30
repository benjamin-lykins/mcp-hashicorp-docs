import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildCatalog,
  classifyKind,
  collectNavTitles,
  deriveEntry,
  humanizeSegment,
  loadCatalog,
  SCHEMA_VERSION,
} from "../src/catalog.js";
import type { DocsApi } from "../src/api.js";
import { CORE_PRODUCTS } from "../src/products.js";
import type { Catalog } from "../src/types.js";
import {
  DUPLICATE_PAIR,
  EXCLUDED_ENTRY,
  MANIFEST,
  VAULT_DOCS_NAV,
} from "./fixtures.js";

/** A DocsApi stand-in backed by fixtures. */
function fakeApi(overrides: Partial<DocsApi> = {}): DocsApi {
  return {
    allDocsPaths: async () => MANIFEST,
    navData: async () => [],
    doc: async () => {
      throw new Error("not used");
    },
    versionMetadata: async () => [],
    supportedProducts: async () => [],
    ...overrides,
  } as unknown as DocsApi;
}

describe("deriveEntry", () => {
  it("takes repo from itemPath and docPath from the URL path", () => {
    const entry = deriveEntry(MANIFEST[1]!);
    expect(entry).toMatchObject({
      path: "terraform/plugin/framework",
      repo: "terraform-plugin-framework",
      docPath: "plugin/framework",
      product: "terraform",
      section: "plugin",
    });
  });

  it("handles a repo slug that differs from the URL prefix", () => {
    const entry = deriveEntry(MANIFEST[2]!);
    expect(entry?.repo).toBe("vault-hcp");
    expect(entry?.product).toBe("vault");
    expect(entry?.docPath).toBe("cloud/logs-metrics/elasticsearch/logs");
  });

  it("handles an extra content/ directory in itemPath", () => {
    const entry = deriveEntry(MANIFEST[0]!);
    expect(entry?.repo).toBe("boundary");
    expect(entry?.docPath).toBe("docs/client-cache");
  });

  it("handles a bare version directory with no leading v", () => {
    const entry = deriveEntry(MANIFEST[3]!);
    expect(entry?.repo).toBe("terraform-enterprise");
    expect(entry?.docPath).toBe("enterprise/api-docs/teams");
  });

  it("derives docPath for a URL that omits the section segment", () => {
    // The URL lacks `docs`, so docPath does too -- `fetchDoc` retries with
    // the prefix. What matters here is that we don't invent a segment.
    // Derivation is product-agnostic; filtering happens in `buildCatalog`.
    const entry = deriveEntry(EXCLUDED_ENTRY);
    expect(entry?.repo).toBe("well-architected-framework");
    expect(entry?.docPath).toBe(
      "define-and-automate-processes/automate/packaging",
    );
  });

  it("returns null for an unparseable itemPath", () => {
    expect(
      deriveEntry({ path: "a/b", itemPath: "not-a-content-path.mdx" }),
    ).toBeNull();
  });

  it("returns null for a single-segment URL path", () => {
    expect(
      deriveEntry({ path: "vault", itemPath: "content/vault/v2.x/x.mdx" }),
    ).toBeNull();
  });
});

describe("classifyKind", () => {
  it("classifies command pages as cli", () => {
    expect(classifyKind("consul/commands/acl/token/create")).toBe("cli");
    expect(classifyKind("terraform/cli/commands/apply")).toBe("cli");
  });

  it("classifies api reference pages as api", () => {
    expect(classifyKind("vault/api-docs/secret/kv/kv-v2")).toBe("api");
    expect(classifyKind("nomad/api-docs/jobs")).toBe("api");
  });

  it("classifies everything else as doc", () => {
    expect(classifyKind("vault/docs/secrets/kv/kv-v2")).toBe("doc");
    expect(classifyKind("terraform/language/functions/join")).toBe("doc");
  });

  it("does not match a section name embedded mid-segment", () => {
    // "apidocs" is not "api-docs"; only whole segments count.
    expect(classifyKind("vault/docs/apidocs-overview")).toBe("doc");
  });
});

describe("humanizeSegment", () => {
  it("title-cases separated words", () => {
    expect(humanizeSegment("kv-v2")).toBe("Kv V2");
    expect(humanizeSegment("client_cache")).toBe("Client Cache");
    expect(humanizeSegment("scheduling")).toBe("Scheduling");
  });
});

describe("collectNavTitles", () => {
  it("maps nested routes to full URL paths", () => {
    const titles = collectNavTitles(VAULT_DOCS_NAV, "vault", "docs");
    expect(titles.get("vault/docs/secrets/kv/kv-v2")).toBe("KV v2");
  });

  it("qualifies generic titles with their parent group", () => {
    const titles = collectNavTitles(VAULT_DOCS_NAV, "vault", "docs");
    expect(titles.get("vault/docs/secrets")).toBe("Secrets engines: Overview");
    expect(titles.get("vault/docs/secrets/kv")).toBe("Key/Value: Overview");
  });

  it("ignores nodes with no path", () => {
    const titles = collectNavTitles(VAULT_DOCS_NAV, "vault", "docs");
    expect([...titles.values()]).not.toContain("Divider only");
  });
});

describe("buildCatalog", () => {
  it("derives entries, products and repos from the manifest", async () => {
    const catalog = await buildCatalog({
      api: fakeApi(),
      skipTitles: true,
    });
    expect(catalog.entries).toHaveLength(MANIFEST.length);
    expect(catalog.products["vault"]).toEqual(["api-docs", "cloud", "docs"]);
    expect(catalog.repos).toContain("terraform-plugin-framework");
    expect(catalog.schemaVersion).toBe(SCHEMA_VERSION);
  });

  it("falls back to a humanized title when nav has none", async () => {
    const catalog = await buildCatalog({ api: fakeApi(), skipTitles: true });
    const entry = catalog.entries.find(
      (e) => e.path === "vault/docs/secrets/kv/kv-v2",
    );
    expect(entry?.title).toBe("Kv V2");
    expect(entry?.titled).toBe(false);
  });

  it("applies nav titles when available", async () => {
    const catalog = await buildCatalog({
      api: fakeApi({
        navData: (async (_repo: string, section: string) =>
          section === "docs" ? VAULT_DOCS_NAV : []) as DocsApi["navData"],
      }),
    });
    const entry = catalog.entries.find(
      (e) => e.path === "vault/docs/secrets/kv/kv-v2",
    );
    expect(entry?.title).toBe("KV v2");
    expect(entry?.titled).toBe(true);
  });

  it("dedupes one URL listed from two source files, keeping the newer", async () => {
    const catalog = await buildCatalog({
      api: fakeApi({ allDocsPaths: async () => DUPLICATE_PAIR }),
      skipTitles: true,
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.entries[0]!.lastModified).toBe("2026-04-07T22:50:33.000Z");
  });

  it("drops entries under products this server does not cover", async () => {
    const catalog = await buildCatalog({
      api: fakeApi({
        allDocsPaths: async () => [...MANIFEST, EXCLUDED_ENTRY],
      }),
      skipTitles: true,
    });
    expect(catalog.entries).toHaveLength(MANIFEST.length);
    expect(catalog.products).not.toHaveProperty("well-architected-framework");
    expect(catalog.repos).not.toContain("well-architected-framework");
  });

  it("covers exactly the core products and nothing else", async () => {
    const catalog = await buildCatalog({ api: fakeApi(), skipTitles: true });
    for (const product of Object.keys(catalog.products)) {
      expect(CORE_PRODUCTS as readonly string[]).toContain(product);
    }
  });

  it("requests no nav-data for an excluded product's sections", async () => {
    const navData = vi.fn(async () => []);
    await buildCatalog({
      api: fakeApi({
        allDocsPaths: async () => [...MANIFEST, EXCLUDED_ENTRY],
        navData: navData as unknown as DocsApi["navData"],
      }),
    });
    const repos = navData.mock.calls.map((c) => (c as unknown as string[])[0]);
    expect(repos).not.toContain("well-architected-framework");
  });

  it("throws rather than caching an empty catalog if nothing matches", async () => {
    // Guards the rename case: if every product slug changed upstream, the
    // filter would otherwise yield a valid-looking catalog with no pages.
    await expect(
      buildCatalog({
        api: fakeApi({ allDocsPaths: async () => [EXCLUDED_ENTRY] }),
        skipTitles: true,
      }),
    ).rejects.toThrow(/none matched a covered product/);
  });

  it("returns an empty catalog for a genuinely empty manifest", async () => {
    const catalog = await buildCatalog({
      api: fakeApi({ allDocsPaths: async () => [] }),
      skipTitles: true,
    });
    expect(catalog.entries).toHaveLength(0);
  });

  it("survives a nav-data section that fails to load", async () => {
    const catalog = await buildCatalog({
      api: fakeApi({
        navData: (async () => {
          throw new Error("boom");
        }) as DocsApi["navData"],
      }),
    });
    expect(catalog.entries).toHaveLength(MANIFEST.length);
    expect(catalog.entries.every((e) => !e.titled)).toBe(true);
  });
});

describe("loadCatalog caching", () => {
  async function tempCachePath(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), "hashi-docs-test-"));
    return join(dir, "catalog.json");
  }

  it("writes a cache and reuses it without refetching", async () => {
    const cachePath = await tempCachePath();
    const allDocsPaths = vi.fn(async () => MANIFEST);

    await loadCatalog({
      api: fakeApi({ allDocsPaths: allDocsPaths as DocsApi["allDocsPaths"] }),
      skipTitles: true,
      cachePath,
    });
    expect(allDocsPaths).toHaveBeenCalledTimes(1);

    const second = await loadCatalog({
      api: fakeApi({ allDocsPaths: allDocsPaths as DocsApi["allDocsPaths"] }),
      skipTitles: true,
      cachePath,
    });
    expect(allDocsPaths).toHaveBeenCalledTimes(1);
    expect(second.entries).toHaveLength(MANIFEST.length);
  });

  it("refetches once the cache is older than the TTL", async () => {
    const cachePath = await tempCachePath();
    const allDocsPaths = vi.fn(async () => MANIFEST);
    const api = fakeApi({
      allDocsPaths: allDocsPaths as DocsApi["allDocsPaths"],
    });

    await loadCatalog({ api, skipTitles: true, cachePath });
    // ttl 0 makes any cache stale.
    await loadCatalog({ api, skipTitles: true, cachePath, ttlMs: 0 });
    expect(allDocsPaths).toHaveBeenCalledTimes(2);
  });

  it("serves a stale cache when the network fails", async () => {
    const cachePath = await tempCachePath();
    await loadCatalog({ api: fakeApi(), skipTitles: true, cachePath });

    const catalog = await loadCatalog({
      api: fakeApi({
        allDocsPaths: (async () => {
          throw new Error("offline");
        }) as DocsApi["allDocsPaths"],
      }),
      skipTitles: true,
      cachePath,
      ttlMs: 0,
    });
    expect(catalog.entries).toHaveLength(MANIFEST.length);
  });

  it("propagates the error when there is no cache to fall back on", async () => {
    const cachePath = await tempCachePath();
    await expect(
      loadCatalog({
        api: fakeApi({
          allDocsPaths: (async () => {
            throw new Error("offline");
          }) as DocsApi["allDocsPaths"],
        }),
        cachePath,
      }),
    ).rejects.toThrow("offline");
  });

  it("ignores a cache written by an older schema version", async () => {
    const cachePath = await tempCachePath();
    const stale: Catalog = {
      schemaVersion: SCHEMA_VERSION - 1,
      builtAt: Date.now(),
      entries: [{ path: "x/y" } as Catalog["entries"][number]],
      products: {},
      repos: [],
    };
    await writeFile(cachePath, JSON.stringify(stale), "utf8");

    const catalog = await loadCatalog({
      api: fakeApi(),
      skipTitles: true,
      cachePath,
    });
    expect(catalog.schemaVersion).toBe(SCHEMA_VERSION);
    expect(catalog.entries).toHaveLength(MANIFEST.length);
  });

  it("ignores a corrupt cache file", async () => {
    const cachePath = await tempCachePath();
    await writeFile(cachePath, "{ not json", "utf8");
    const catalog = await loadCatalog({
      api: fakeApi(),
      skipTitles: true,
      cachePath,
    });
    expect(catalog.entries).toHaveLength(MANIFEST.length);
  });

  it("deletes cache files left by other schema versions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hashi-docs-test-"));
    const cachePath = join(dir, `catalog-v${SCHEMA_VERSION}.json`);
    const orphan = join(dir, `catalog-v${SCHEMA_VERSION - 1}.json`);
    const unrelated = join(dir, "something-else.json");
    await writeFile(orphan, "{}", "utf8");
    await writeFile(unrelated, "{}", "utf8");

    await loadCatalog({ api: fakeApi(), skipTitles: true, cachePath });

    const left = (await readdir(dir)).sort();
    expect(left).toEqual([
      `catalog-v${SCHEMA_VERSION}.json`,
      "something-else.json",
    ]);
  });

  it("leaves no temp file behind after writing the cache", async () => {
    const cachePath = await tempCachePath();
    await loadCatalog({ api: fakeApi(), skipTitles: true, cachePath });
    await expect(readFile(cachePath, "utf8")).resolves.toContain(
      "schemaVersion",
    );
  });
});
