/** A documentation page's classification, derived from its URL path. */
export type DocKind = "doc" | "cli" | "api";

/** Raw entry from `GET /api/all-docs-paths`. */
export interface ManifestEntry {
  /** URL path on developer.hashicorp.com, e.g. "vault/docs/secrets/kv/kv-v2". */
  path: string;
  /** Source file location, e.g. "content/vault/v2.x/content/docs/.../index.mdx". */
  itemPath: string;
  created_at?: string;
  last_modified?: string;
}

/**
 * A catalog entry: everything needed to rank a doc and then fetch it.
 *
 * `repo` and `docPath` together address the content API, and they are NOT
 * simply the first/rest of `path` -- see `deriveEntry` in catalog.ts.
 */
export interface DocEntry {
  /** URL path, and the stable public identifier we expose to tool callers. */
  path: string;
  /** Content-API repo slug, e.g. "terraform-plugin-framework". */
  repo: string;
  /** Path passed to the content API after the version segment. */
  docPath: string;
  /** URL prefix segment, e.g. "terraform" -- what a user calls the product. */
  product: string;
  /** Second URL segment, e.g. "docs" / "api-docs" / "commands". */
  section: string;
  /** Human title from nav-data, or humanized from the path as a fallback. */
  title: string;
  /** True when `title` came from nav-data rather than the path fallback. */
  titled: boolean;
  kind: DocKind;
  lastModified?: string;
}

/** One `navData` node from `GET /api/content/{repo}/nav-data/{version}/{sub}`. */
export interface NavNode {
  title?: string;
  path?: string;
  href?: string;
  routes?: NavNode[];
  /** Dividers and headings carry neither path nor routes. */
  heading?: string;
}

/** Result payload from `GET /api/content/{repo}/doc/{version}/{docPath}`. */
export interface DocContent {
  fullPath: string;
  product: string;
  version: string;
  subpath?: string;
  markdownSource: string;
  metadata?: {
    page_title?: string;
    description?: string;
    [k: string]: unknown;
  };
  created_at?: string;
  last_modified?: string;
  githubFile?: string;
}

/** One entry from `GET /api/content/{repo}/version-metadata`. */
export interface VersionInfo {
  version: string;
  releaseStage?: string;
  isLatest?: boolean;
}

/** The built catalog, as persisted to disk. */
export interface Catalog {
  /** Schema version; bump to invalidate on-disk caches after a shape change. */
  schemaVersion: number;
  builtAt: number;
  entries: DocEntry[];
  /** Product URL prefix -> sections present for it. */
  products: Record<string, string[]>;
  /** Content-API repo slugs seen in the manifest. */
  repos: string[];
}
