import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DocsApi, mapLimit } from "./api.js";
import { isCoreProduct } from "./products.js";
import type {
  Catalog,
  DocEntry,
  DocKind,
  ManifestEntry,
  NavNode,
} from "./types.js";

/**
 * Bump to invalidate every on-disk cache after changing `DocEntry` -- or
 * after changing which products the catalog covers, since a cache written by
 * an older build would still carry the ones now excluded.
 */
export const SCHEMA_VERSION = 2;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const NAV_CONCURRENCY = 16;

export function defaultCachePath(): string {
  const base =
    process.env.HASHICORP_DOCS_CACHE_DIR ??
    join(
      process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"),
      "mcp-hashicorp-docs",
    );
  return join(base, `catalog-v${SCHEMA_VERSION}.json`);
}

/**
 * Classify a doc from its URL path.
 *
 * Reference pages are the highest-traffic lookups, so making them filterable
 * is what lets `search` serve CLI/API questions without a separate tool.
 */
export function classifyKind(path: string): DocKind {
  const padded = `/${path}/`;
  if (/\/(commands|cli|tfctl-cli)\//.test(padded)) return "cli";
  if (/\/(api-docs|api)\//.test(padded)) return "api";
  return "doc";
}

/** "kv-v2" -> "Kv V2". Used only when nav-data has no title for a path. */
export function humanizeSegment(segment: string): string {
  return segment
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/**
 * Turn a manifest entry into an addressable catalog entry.
 *
 * The important subtlety: the content API needs `(repo, docPath)`, and
 * `docPath` must come from the *URL* path minus its first segment -- NOT from
 * `itemPath`. Source layouts differ per repo (some nest under an extra
 * `content/` directory, some put the section segment in a different place),
 * so deriving `docPath` from `itemPath` fails on most repos. Only the repo
 * slug is taken from `itemPath`.
 *
 *   path:     "terraform/plugin/framework"
 *   itemPath: "content/terraform-plugin-framework/v1.18.x/docs/.../index.mdx"
 *   =>        repo "terraform-plugin-framework", docPath "plugin/framework"
 */
export function deriveEntry(entry: ManifestEntry): DocEntry | null {
  const repo = /^content\/([^/]+)\//.exec(entry.itemPath)?.[1];
  if (!repo) return null;

  const segments = entry.path.split("/").filter(Boolean);
  if (segments.length < 2) return null;

  const product = segments[0] as string;
  const section = segments[1] as string;
  const docPath = segments.slice(1).join("/");
  const last = segments[segments.length - 1] as string;

  return {
    path: segments.join("/"),
    repo,
    docPath,
    product,
    section,
    title: humanizeSegment(last),
    titled: false,
    kind: classifyKind(entry.path),
    lastModified: entry.last_modified,
  };
}

/**
 * Titles that say nothing on their own. Hundreds of section index pages are
 * titled just "Overview" in the nav, which makes them unfindable by search
 * and ambiguous in a result list, so they get qualified with their group.
 */
const GENERIC_TITLES = new Set([
  "overview",
  "introduction",
  "index",
  "about",
]);

/**
 * Collect `path -> title` from a nav tree, recursing through `routes`.
 *
 * `ancestors` carries enclosing group titles so that a node titled
 * "Overview" under a "Service mesh" group becomes "Service mesh: Overview".
 */
export function collectNavTitles(
  nodes: readonly NavNode[],
  product: string,
  section: string,
  out: Map<string, string> = new Map(),
  ancestors: readonly string[] = [],
): Map<string, string> {
  for (const node of nodes) {
    if (node.title && typeof node.path === "string") {
      // nav paths are relative to the section, and "" means the section index.
      const rel = node.path.replace(/^\/+|\/+$/g, "");
      const full = [product, section, rel].filter(Boolean).join("/");
      const parent = ancestors[ancestors.length - 1];
      const title =
        parent && GENERIC_TITLES.has(node.title.toLowerCase())
          ? `${parent}: ${node.title}`
          : node.title;
      if (!out.has(full)) out.set(full, title);
    }
    if (node.routes?.length) {
      collectNavTitles(
        node.routes,
        product,
        section,
        out,
        node.title ? [...ancestors, node.title] : ancestors,
      );
    }
  }
  return out;
}

export interface BuildOptions {
  api?: DocsApi;
  /** Skip nav-data enrichment (faster; titles fall back to path segments). */
  skipTitles?: boolean;
}

/**
 * Fetch the manifest and enrich it with human titles from nav-data.
 *
 * Nav sections are *discovered* from the manifest rather than hardcoded: a
 * fixed list of likely section names missed a third of the repos and hid
 * real sections like `vault/ai`, `nomad/tools` and `terraform/internals`.
 *
 * Products outside `CORE_PRODUCTS` are dropped here, at the single point
 * every catalog passes through, so nothing downstream -- the cache, the
 * index, the tools -- has to know about the distinction. Filtering before
 * the section scan below also means no nav-data is fetched for them.
 */
export async function buildCatalog(opts: BuildOptions = {}): Promise<Catalog> {
  const api = opts.api ?? new DocsApi();
  const manifest = await api.allDocsPaths();

  // Dedupe by URL path. A handful of pages exist upstream as both `x.mdx` and
  // `x/index.mdx`, which the manifest lists twice for the same URL; they
  // resolve to the same content-API request, so keep whichever is newer.
  const unique = new Map<string, DocEntry>();
  for (const raw of manifest) {
    const entry = deriveEntry(raw);
    if (!entry) continue;
    if (!isCoreProduct(entry.product)) continue;
    const existing = unique.get(entry.path);
    if (
      !existing ||
      (entry.lastModified ?? "") > (existing.lastModified ?? "")
    ) {
      unique.set(entry.path, entry);
    }
  }
  const entries = [...unique.values()];

  // A non-empty manifest that yields no entries means every product slug we
  // filter on has gone away upstream. Fail loudly rather than cache an empty
  // catalog -- `loadCatalog` can then still serve a stale one, and the server
  // reports a load error instead of answering every query with "no results".
  if (entries.length === 0 && manifest.length > 0) {
    throw new Error(
      `manifest had ${manifest.length} entries but none matched a covered ` +
        `product; HashiCorp may have renamed a product URL prefix`,
    );
  }

  // Unique (repo, product, section) triples to request nav-data for.
  const sections = new Map<
    string,
    { repo: string; product: string; section: string }
  >();
  const products: Record<string, string[]> = {};
  for (const e of entries) {
    sections.set(`${e.repo}|${e.product}|${e.section}`, {
      repo: e.repo,
      product: e.product,
      section: e.section,
    });
    const list = (products[e.product] ??= []);
    if (!list.includes(e.section)) list.push(e.section);
  }
  for (const list of Object.values(products)) list.sort();

  if (!opts.skipTitles) {
    const jobs = [...sections.values()];
    const navResults = await mapLimit(jobs, NAV_CONCURRENCY, async (job) => {
      const nav = await api.navData(job.repo, job.section);
      return collectNavTitles(nav, job.product, job.section);
    });

    const titles = new Map<string, string>();
    for (const result of navResults) {
      if (!result) continue;
      for (const [path, title] of result) {
        if (!titles.has(path)) titles.set(path, title);
      }
    }

    for (const entry of entries) {
      const title = titles.get(entry.path);
      if (title) {
        entry.title = title;
        entry.titled = true;
      }
    }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    builtAt: Date.now(),
    entries,
    products,
    repos: [...new Set(entries.map((e) => e.repo))].sort(),
  };
}

function isFresh(catalog: Catalog, ttlMs: number): boolean {
  return (
    catalog.schemaVersion === SCHEMA_VERSION &&
    Date.now() - catalog.builtAt < ttlMs
  );
}

async function readCache(path: string): Promise<Catalog | null> {
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as Catalog;
    if (parsed.schemaVersion !== SCHEMA_VERSION) return null;
    if (!Array.isArray(parsed.entries) || parsed.entries.length === 0) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function writeCache(path: string, catalog: Catalog): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    // Write-then-rename so a crash mid-write cannot leave a torn cache file.
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(catalog), "utf8");
    const { rename } = await import("node:fs/promises");
    await rename(tmp, path);
    await pruneOldCaches(path);
  } catch {
    // A read-only cache dir is not a reason to fail a request.
  }
}

/**
 * Delete cache files written by other schema versions.
 *
 * The version lives in the filename, so without this every `SCHEMA_VERSION`
 * bump abandons a ~1.3MB file in the cache directory forever.
 */
async function pruneOldCaches(current: string): Promise<void> {
  const dir = dirname(current);
  const keep = basename(current);
  try {
    const { readdir, unlink } = await import("node:fs/promises");
    for (const name of await readdir(dir)) {
      if (name === keep) continue;
      if (!/^catalog-v\d+\.json$/.test(name)) continue;
      await unlink(join(dir, name)).catch(() => {});
    }
  } catch {
    // Leaving a stale file behind is harmless; never fail a request for it.
  }
}

export interface LoadOptions extends BuildOptions {
  cachePath?: string;
  ttlMs?: number;
  /** Ignore any existing cache and rebuild. */
  force?: boolean;
}

/**
 * Return a catalog, preferring a fresh cache, then the network, then a stale
 * cache.
 *
 * Serving stale data beats failing: a day-old path list still answers almost
 * every query, and doc content is always fetched live regardless.
 */
export async function loadCatalog(opts: LoadOptions = {}): Promise<Catalog> {
  const cachePath = opts.cachePath ?? defaultCachePath();
  const ttlMs = opts.ttlMs ?? CACHE_TTL_MS;

  const cached = opts.force ? null : await readCache(cachePath);
  if (cached && isFresh(cached, ttlMs)) return cached;

  try {
    const fresh = await buildCatalog(opts);
    await writeCache(cachePath, fresh);
    return fresh;
  } catch (err) {
    if (cached) return cached;
    throw err;
  }
}

/** Process-wide memoized catalog, so concurrent tool calls share one build. */
let pending: Promise<Catalog> | null = null;

export function getCatalog(opts: LoadOptions = {}): Promise<Catalog> {
  if (!pending) {
    pending = loadCatalog(opts).catch((err) => {
      // Don't cache the failure; the next call should retry.
      pending = null;
      throw err;
    });
  }
  return pending;
}

export function resetCatalogCache(): void {
  pending = null;
}
