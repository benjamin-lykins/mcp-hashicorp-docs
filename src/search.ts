import MiniSearch from "minisearch";
import type { Catalog, DocEntry, DocKind } from "./types.js";

export interface SearchOptions {
  product?: string;
  kind?: DocKind | "all";
  limit?: number;
}

export interface SearchHit extends DocEntry {
  score: number;
  url: string;
}

/** Canonical public URL for a doc path. */
export function docUrl(path: string): string {
  return `https://developer.hashicorp.com/${path}`;
}

/**
 * Split a path into searchable words.
 *
 * Paths carry most of the signal we have (there is no body text in the
 * manifest), so "vault/docs/secrets/kv/kv-v2" has to match a query like
 * "kv v2 secret" -- hence splitting on separators *and* on digit boundaries
 * so "kv-v2" also yields "v" + "2".
 */
export function tokenizePath(path: string): string[] {
  return path
    .split(/[/\-_.]+/)
    .flatMap((part) => {
      const pieces = [part];
      const split = part.replace(/([a-z])(\d)/gi, "$1 $2").split(" ");
      if (split.length > 1) pieces.push(...split);
      return pieces;
    })
    .filter((t) => t.length > 0);
}

/**
 * Mild preference for shallower paths: ~8% per segment past `product/section`,
 * bottoming out so deep pages still win when they match much better.
 */
function depthFactor(path: string): number {
  const depth = path.split("/").length;
  return Math.max(0.75, 1 - 0.08 * Math.max(0, depth - 3));
}

/** A searchable projection of a catalog entry. */
interface IndexDoc {
  id: string;
  title: string;
  pathText: string;
  product: string;
  section: string;
}

/**
 * How much to favour docs in a product the query names by name. Enough that
 * "vault database credentials" stays inside Vault's docs instead of matching
 * a Terraform page titled "Vault-backed credentials", but not so much that a
 * genuinely cross-product query ("nomad consul service mesh") is forced into
 * one product.
 */
const PRODUCT_INTENT_BOOST = 2;

/**
 * Drop hits scoring below this fraction of the best hit.
 *
 * OR matching means a query sharing one incidental word with a page still
 * produces a hit. Those trail far below the real matches, and returning them
 * is worse than returning nothing -- a caller cannot tell a weak match from
 * a strong one, so a junk result reads as an answer.
 */
const RELATIVE_SCORE_FLOOR = 0.25;

export class DocSearch {
  private readonly index: MiniSearch<IndexDoc>;
  private readonly byPath: Map<string, DocEntry>;
  private readonly productNames: Set<string>;

  constructor(private readonly catalog: Catalog) {
    this.byPath = new Map(catalog.entries.map((e) => [e.path, e]));
    this.productNames = new Set(Object.keys(catalog.products));

    this.index = new MiniSearch<IndexDoc>({
      fields: ["title", "pathText", "product", "section"],
      storeFields: ["id"],
      // Paths are already tokenized into `pathText`; keep the default
      // tokenizer simple and lowercase everything for matching.
      processTerm: (term) => term.toLowerCase(),
      searchOptions: {
        boost: { title: 3, pathText: 1.5, product: 3, section: 0.5 },
        prefix: true,
        fuzzy: 0.2,
        // OR, not AND: queries are natural-language-ish and often include a
        // word that appears in no path ("vault transit encryption"), where
        // AND would return one poor match or nothing. MiniSearch already
        // ranks docs matching more terms higher.
        combineWith: "OR",
      },
    });

    this.index.addAll(
      catalog.entries.map((e) => ({
        id: e.path,
        title: e.title,
        pathText: tokenizePath(e.path).join(" "),
        product: e.product,
        section: e.section,
      })),
    );
  }

  get size(): number {
    return this.catalog.entries.length;
  }

  /** Product URL prefix -> its sections. */
  get products(): Record<string, string[]> {
    return this.catalog.products;
  }

  /** Page count for a product, or for one section of it. */
  countFor(product: string, section?: string): number {
    let n = 0;
    for (const e of this.catalog.entries) {
      if (e.product !== product) continue;
      if (section && e.section !== section) continue;
      n++;
    }
    return n;
  }

  /**
   * The content-API repo backing a product (optionally a section).
   *
   * One product URL prefix can span several repos -- `terraform` pages come
   * from `terraform`, `terraform-enterprise`, `terraform-cdk` and more -- so
   * this picks the repo that serves the most pages for the request.
   */
  repoFor(product: string, section?: string): string | undefined {
    const counts = new Map<string, number>();
    for (const e of this.catalog.entries) {
      if (e.product !== product) continue;
      if (section && e.section !== section) continue;
      counts.set(e.repo, (counts.get(e.repo) ?? 0) + 1);
    }
    let best: string | undefined;
    let bestCount = 0;
    for (const [repo, count] of counts) {
      if (count > bestCount) {
        best = repo;
        bestCount = count;
      }
    }
    return best;
  }

  /** All entries in one product/section, in path order. */
  pathsIn(product: string, section: string): DocEntry[] {
    return this.catalog.entries
      .filter((e) => e.product === product && e.section === section)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  entry(path: string): DocEntry | undefined {
    return this.byPath.get(path);
  }

  /** The product a query names outright, if any ("vault kv v2" -> "vault"). */
  private productIntent(query: string): string | null {
    for (const token of query.toLowerCase().split(/[^a-z0-9-]+/)) {
      if (token && this.productNames.has(token)) return token;
    }
    return null;
  }

  /**
   * Rank docs for a query.
   *
   * Filters are applied inside MiniSearch so that `limit` counts only
   * matching docs -- filtering afterwards would silently return fewer
   * results than asked for.
   */
  search(query: string, opts: SearchOptions = {}): SearchHit[] {
    const limit = Math.min(Math.max(opts.limit ?? 10, 1), 50);
    const product = opts.product?.toLowerCase();
    const kind = opts.kind && opts.kind !== "all" ? opts.kind : undefined;

    const matches = (entry: DocEntry | undefined): boolean => {
      if (!entry) return false;
      if (product && entry.product !== product) return false;
      if (kind && entry.kind !== kind) return false;
      return true;
    };

    const results = this.index.search(query, {
      filter: (r) => matches(this.byPath.get(r.id as string)),
    });

    // If the query names a product, that is a strong intent signal.
    const intended = product ? null : this.productIntent(query);

    // Prefer shallower pages among comparable matches. A section index like
    // `vault/docs/secrets/transit` is usually the better answer than one of
    // its children when the query doesn't name the child's specific topic,
    // but it loses on raw term matching because its path is shorter.
    const scored = results
      .map((result) => {
        const entry = this.byPath.get(result.id as string);
        if (!entry) return null;
        const intentBoost =
          intended && entry.product === intended ? PRODUCT_INTENT_BOOST : 1;
        return {
          entry,
          score: result.score * depthFactor(entry.path) * intentBoost,
        };
      })
      .filter((x): x is { entry: DocEntry; score: number } => x !== null)
      .sort((a, b) => b.score - a.score);

    const best = scored[0]?.score ?? 0;
    const floor = best * RELATIVE_SCORE_FLOOR;
    const kept = scored.filter((x) => x.score >= floor);

    return kept.slice(0, limit).map(({ entry, score }) => ({
      ...entry,
      score,
      url: docUrl(entry.path),
    }));
  }

  /**
   * Closest paths to a malformed one, for "did you mean" suggestions.
   *
   * Matching on path words rather than the title because the input here is a
   * path the caller already believes exists.
   */
  suggest(path: string, limit = 5): SearchHit[] {
    return this.search(tokenizePath(path).join(" "), { limit });
  }
}

let cached: { catalog: Catalog; search: DocSearch } | null = null;

/** Build (or reuse) the search index for a catalog. */
export function getSearch(catalog: Catalog): DocSearch {
  if (cached?.catalog === catalog) return cached.search;
  const search = new DocSearch(catalog);
  cached = { catalog, search };
  return search;
}
