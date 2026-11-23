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
 * A few products (the Well-Architected Framework today) publish URLs that
 * omit the `docs` section segment the content API still expects. Rather than
 * hardcode the product list, just try the obvious alternative on a 404.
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
