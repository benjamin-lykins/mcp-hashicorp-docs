import { DocsApi, DocsApiError } from "./api.js";
import type { DocContent, DocEntry } from "./types.js";

/**
 * Normalize whatever a caller passes as a "path".
 *
 * Models paste full developer.hashicorp.com URLs, leading slashes, trailing
 * slashes, `.html` suffixes and anchors, so accept all of them rather than
 * making the caller get it exactly right.
 */
export function normalizeDocPath(input: string): string {
  let path = input.trim();
  path = path.replace(/^https?:\/\/(?:www\.)?developer\.hashicorp\.com/i, "");
  path = path.replace(/[?#].*$/, "");
  path = path.replace(/\.html?$/i, "");
  path = path.replace(/^\/+/, "").replace(/\/+$/, "");
  return path;
}

/**
 * Fetch a doc, retrying once with a `docs/` prefix.
 *
 * Some products publish URLs that omit the `docs` section segment the content
 * API still expects. No covered product needs this today -- the
 * Well-Architected Framework did, and it is now out of scope -- but it is
 * kept as a cheap guard: the retry only ever fires on a 404 that was already
 * going to fail, so it can turn a failure into an answer and never the
 * reverse. `scripts/live-check.ts` would surface it if a product regressed
 * into needing it again.
 */
export async function fetchDoc(
  api: DocsApi,
  entry: DocEntry,
  version = "latest",
): Promise<DocContent> {
  try {
    return await api.doc(entry.repo, entry.docPath, version);
  } catch (err) {
    if (!(err instanceof DocsApiError) || !err.isNotFound) throw err;
    if (entry.docPath.startsWith("docs/")) throw err;
    return api.doc(entry.repo, `docs/${entry.docPath}`, version);
  }
}
