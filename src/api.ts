import type {
  DocContent,
  ManifestEntry,
  NavNode,
  VersionInfo,
} from "./types.js";

/**
 * Client for the HashiCorp dev-portal "Unified Docs" API.
 *
 * This is the service developer.hashicorp.com itself reads from. It is public
 * and unauthenticated but undocumented, so every request funnels through this
 * one module -- if HashiCorp moves it, this is the only file to change.
 */
export const DEFAULT_BASE_URL =
  "https://web-unified-docs-hashicorp.vercel.app";

export class DocsApiError extends Error {
  constructor(
    message: string,
    readonly status: number | undefined,
    readonly url: string,
  ) {
    super(message);
    this.name = "DocsApiError";
  }

  /** A 404 means "no such doc", which callers handle rather than propagate. */
  get isNotFound(): boolean {
    return this.status === 404;
  }
}

interface ApiEnvelope<T> {
  meta?: { status_code?: number; status_text?: string };
  result?: T;
}

export interface DocsApiOptions {
  baseUrl?: string;
  /** Per-attempt timeout in ms. */
  timeoutMs?: number;
  /** Additional attempts after the first. */
  retries?: number;
}

export class DocsApi {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;

  constructor(opts: DocsApiOptions = {}) {
    this.baseUrl = (
      opts.baseUrl ??
      process.env.HASHICORP_DOCS_API_URL ??
      DEFAULT_BASE_URL
    ).replace(/\/+$/, "");
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.retries = opts.retries ?? 2;
  }

  /**
   * GET a JSON endpoint, retrying transient failures.
   *
   * 4xx responses are not retried -- they are answers, not failures. Only
   * network errors, timeouts and 5xx get another attempt.
   */
  private async getJson<T>(path: string): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.retries; attempt++) {
      if (attempt > 0) {
        // 250ms, 500ms, ... -- enough to ride out a cold serverless start.
        await delay(250 * 2 ** (attempt - 1));
      }
      try {
        const res = await fetch(url, {
          headers: { accept: "application/json" },
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!res.ok) {
          const err = new DocsApiError(
            `HTTP ${res.status} ${res.statusText}`,
            res.status,
            url,
          );
          if (res.status < 500) throw err;
          lastError = err;
          continue;
        }

        return (await res.json()) as T;
      } catch (err) {
        if (err instanceof DocsApiError && err.status && err.status < 500) {
          throw err;
        }
        lastError = err;
      }
    }

    const reason =
      lastError instanceof Error ? lastError.message : String(lastError);
    throw new DocsApiError(
      `request failed after ${this.retries + 1} attempts: ${reason}`,
      lastError instanceof DocsApiError ? lastError.status : undefined,
      url,
    );
  }

  /**
   * Unwrap the `{ meta, result }` envelope.
   *
   * The API sometimes returns HTTP 200 with a 404 status *inside* the
   * envelope, so the inner code has to be checked too.
   */
  private async getResult<T>(path: string): Promise<T> {
    const body = await this.getJson<ApiEnvelope<T>>(path);
    const inner = body.meta?.status_code;
    if (inner && inner >= 400) {
      throw new DocsApiError(
        `API returned ${inner} ${body.meta?.status_text ?? ""}`.trim(),
        inner,
        `${this.baseUrl}${path}`,
      );
    }
    if (body.result === undefined) {
      throw new DocsApiError(
        "response had no `result` field",
        undefined,
        `${this.baseUrl}${path}`,
      );
    }
    return body.result;
  }

  /** Repo slugs the API serves content for. */
  async supportedProducts(): Promise<string[]> {
    return this.getResult<string[]>("/api/supported-products");
  }

  /** Every documentation path across every product (~5.8k entries, ~1.2MB). */
  async allDocsPaths(): Promise<ManifestEntry[]> {
    return this.getResult<ManifestEntry[]>("/api/all-docs-paths");
  }

  /** Released versions for a repo, newest first, one flagged `isLatest`. */
  async versionMetadata(repo: string): Promise<VersionInfo[]> {
    return this.getResult<VersionInfo[]>(
      `/api/content/${enc(repo)}/version-metadata`,
    );
  }

  /** Navigation tree for one section of a product's docs. */
  async navData(
    repo: string,
    section: string,
    version = "latest",
  ): Promise<NavNode[]> {
    const result = await this.getResult<{ navData?: NavNode[] } | NavNode[]>(
      `/api/content/${enc(repo)}/nav-data/${enc(version)}/${encPath(section)}`,
    );
    if (Array.isArray(result)) return result;
    return result.navData ?? [];
  }

  /** Markdown source and metadata for a single page. */
  async doc(
    repo: string,
    docPath: string,
    version = "latest",
  ): Promise<DocContent> {
    return this.getResult<DocContent>(
      `/api/content/${enc(repo)}/doc/${enc(version)}/${encPath(docPath)}`,
    );
  }
}

function enc(segment: string): string {
  return encodeURIComponent(segment);
}

/** Encode a multi-segment path, preserving the separators. */
function encPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((s) => encodeURIComponent(s))
    .join("/");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run `worker` over `items` with bounded concurrency.
 *
 * The catalog build issues ~60 nav-data requests at once; this keeps that
 * polite without pulling in a dependency. Rejections become `null` so one
 * bad section cannot fail the whole build.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<(R | null)[]> {
  const results = new Array<R | null>(items.length).fill(null);
  let cursor = 0;

  const runners = Array.from({ length: Math.min(limit, items.length) }, () =>
    (async () => {
      while (cursor < items.length) {
        const index = cursor++;
        try {
          results[index] = await worker(items[index] as T, index);
        } catch {
          results[index] = null;
        }
      }
    })(),
  );

  await Promise.all(runners);
  return results;
}
