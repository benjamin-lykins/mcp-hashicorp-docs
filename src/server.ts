import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DocsApi, DocsApiError } from "./api.js";
import { getCatalog, type LoadOptions } from "./catalog.js";
import {
  CORE_PRODUCT_SLUGS,
  CORE_PRODUCTS_TEXT,
  excludedProductName,
} from "./products.js";
import { fetchDoc, normalizeDocPath } from "./resolve.js";
import { DocSearch, docUrl, getSearch } from "./search.js";
import type { NavNode } from "./types.js";

export const SERVER_NAME = "mcp-hashicorp-docs";
export const SERVER_VERSION = "0.1.1";

/** Cap on returned markdown, so one huge page can't blow up the context. */
const MAX_DOC_CHARS = 80_000;
const MAX_NAV_NODES = 400;

interface Deps {
  api?: DocsApi;
  catalogOptions?: LoadOptions;
}

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function errorResult(text: string) {
  return { content: [{ type: "text" as const, text }], isError: true };
}

/** Human-readable reason for a failed API call. */
function describeError(err: unknown): string {
  if (err instanceof DocsApiError) {
    return err.isNotFound
      ? "not found in the HashiCorp docs API"
      : `docs API error: ${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

export function createServer(deps: Deps = {}): McpServer {
  const api = deps.api ?? new DocsApi();
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        `Searches and reads official documentation for HashiCorp's core ` +
        `products: ${CORE_PRODUCTS_TEXT}. Use search_hashicorp_docs to find ` +
        "pages, then get_hashicorp_doc to read one. Prefer these tools over " +
        "web search for questions about these products, and cite the " +
        "returned URL. Other HashiCorp documentation -- Sentinel, Vault " +
        "Radar, Validated Designs, the Well-Architected Framework -- is not " +
        "covered here; use web search for those.",
    },
  );

  /** Catalog + index, built on first use and reused afterwards. */
  const index = async (): Promise<DocSearch> => {
    const catalog = await getCatalog(deps.catalogOptions ?? {});
    return getSearch(catalog);
  };

  server.registerTool(
    "search_hashicorp_docs",
    {
      title: "Search HashiCorp documentation",
      description:
        "Find HashiCorp documentation pages by keyword across " +
        `${CORE_PRODUCTS_TEXT}. Returns ranked page titles, paths and URLs ` +
        "-- not page content; follow up with get_hashicorp_doc to read a " +
        "page. Include the product name in the query (e.g. 'vault kv v2 " +
        "rotation') to focus results. Use kind='cli' for command reference " +
        "pages or kind='api' for HTTP API reference pages.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .describe("Keywords, e.g. 'nomad csi volume' or 'vault approle'."),
        product: z
          .string()
          .optional()
          .describe(
            `Restrict to one product slug. One of: ${CORE_PRODUCT_SLUGS}.`,
          ),
        kind: z
          .enum(["doc", "cli", "api", "all"])
          .optional()
          .describe(
            "Filter by page type: 'doc' guides/concepts, 'cli' command " +
              "reference, 'api' HTTP API reference. Defaults to all.",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(50)
          .optional()
          .describe("Maximum results (default 10)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, product, kind, limit }) => {
      let search: DocSearch;
      try {
        search = await index();
      } catch (err) {
        return errorResult(
          `Could not load the documentation catalog: ${describeError(err)}`,
        );
      }

      const normalizedProduct = product?.trim().toLowerCase();
      const hits = search.search(query, {
        product: normalizedProduct,
        kind,
        limit,
      });

      if (hits.length === 0) {
        const products = Object.keys(search.products).sort().join(", ");
        const excluded = normalizedProduct
          ? excludedProductName(normalizedProduct)
          : null;
        return textResult(
          `No results for ${JSON.stringify(query)}` +
            (normalizedProduct ? ` in product '${normalizedProduct}'` : "") +
            (kind && kind !== "all" ? ` with kind '${kind}'` : "") +
            ".\n\n" +
            (excluded
              ? `This server does not cover ${excluded}; use web search ` +
                `for those docs.\n\n`
              : "") +
            `Available products: ${products}`,
        );
      }

      const lines = hits.map(
        (h, i) =>
          `${i + 1}. ${h.title}\n` +
          `   path: ${h.path}\n` +
          `   product: ${h.product} | kind: ${h.kind}\n` +
          `   url: ${h.url}`,
      );
      return textResult(
        `${hits.length} result(s) for ${JSON.stringify(query)}:\n\n` +
          `${lines.join("\n\n")}\n\n` +
          `Read one with get_hashicorp_doc(path="<path above>").`,
      );
    },
  );

  server.registerTool(
    "get_hashicorp_doc",
    {
      title: "Read a HashiCorp documentation page",
      description:
        "Fetch the full markdown of one HashiCorp documentation page. " +
        "Accepts a path from search_hashicorp_docs (e.g. " +
        "'vault/docs/secrets/kv/kv-v2') or a pasted developer.hashicorp.com " +
        "URL. Pass `version` to read docs for a specific product release " +
        "instead of the latest.",
      inputSchema: {
        path: z
          .string()
          .min(1)
          .describe(
            "Doc path or full developer.hashicorp.com URL, e.g. " +
              "'nomad/docs/concepts/scheduling'.",
          ),
        version: z
          .string()
          .optional()
          .describe(
            "Product version such as 'v1.20.x'. Defaults to the latest " +
              "release. browse_hashicorp_docs lists available versions.",
          ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ path, version }) => {
      let search: DocSearch;
      try {
        search = await index();
      } catch (err) {
        return errorResult(
          `Could not load the documentation catalog: ${describeError(err)}`,
        );
      }

      const normalized = normalizeDocPath(path);
      const entry = search.entry(normalized);

      if (!entry) {
        // A path under an excluded product is not a typo, and suggesting
        // near-miss pages from other products would be actively misleading.
        const excluded = excludedProductName(normalized.split("/")[0] ?? "");
        if (excluded) {
          return errorResult(
            `'${normalized}' is ${excluded} documentation, which this ` +
              `server does not cover. Use web search for that page.`,
          );
        }

        // Otherwise wrong-path is the likeliest failure, so help rather than
        // fail.
        const suggestions = search.suggest(normalized);
        const list = suggestions
          .map((s) => `  - ${s.path}  (${s.title})`)
          .join("\n");
        return errorResult(
          `No documentation page at '${normalized}'.` +
            (list ? `\n\nClosest matches:\n${list}` : "") +
            `\n\nUse search_hashicorp_docs to find the right path.`,
        );
      }

      let doc;
      try {
        doc = await fetchDoc(api, entry, version ?? "latest");
      } catch (err) {
        const hint =
          err instanceof DocsApiError && err.isNotFound && version
            ? ` Version '${version}' may not exist for ${entry.product}; ` +
              `browse_hashicorp_docs(product="${entry.product}") lists versions.`
            : "";
        return errorResult(
          `Failed to fetch '${entry.path}': ${describeError(err)}.${hint}`,
        );
      }

      let markdown = doc.markdownSource ?? "";
      let truncated = "";
      if (markdown.length > MAX_DOC_CHARS) {
        markdown = markdown.slice(0, MAX_DOC_CHARS);
        truncated =
          `\n\n[truncated at ${MAX_DOC_CHARS} characters -- ` +
          `read the full page at ${docUrl(entry.path)}]`;
      }

      const title = doc.metadata?.page_title ?? entry.title;
      const header = [
        `# ${title}`,
        "",
        `- path: ${entry.path}`,
        `- product: ${entry.product}`,
        `- version: ${doc.version ?? version ?? "latest"}`,
        `- url: ${docUrl(entry.path)}`,
        doc.metadata?.description
          ? `- description: ${doc.metadata.description}`
          : null,
        doc.last_modified ? `- last modified: ${doc.last_modified}` : null,
        "",
        "---",
        "",
      ]
        .filter((l) => l !== null)
        .join("\n");

      return textResult(header + markdown + truncated);
    },
  );

  server.registerTool(
    "browse_hashicorp_docs",
    {
      title: "Browse the HashiCorp documentation tree",
      description:
        "List the documentation structure for a product, for when you want " +
        "to see what exists rather than search for a keyword. With no " +
        "arguments, lists all products. With a product, lists its sections " +
        "and available versions. With a product and section, lists that " +
        "section's page tree.",
      inputSchema: {
        product: z
          .string()
          .optional()
          .describe("Product slug, e.g. 'vault'. Omit to list all products."),
        section: z
          .string()
          .optional()
          .describe(
            "Section within the product, e.g. 'docs', 'api-docs', " +
              "'commands'. Omit to list the product's sections.",
          ),
        version: z
          .string()
          .optional()
          .describe("Product version, e.g. 'v1.20.x'. Defaults to latest."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ product, section, version }) => {
      let search: DocSearch;
      try {
        search = await index();
      } catch (err) {
        return errorResult(
          `Could not load the documentation catalog: ${describeError(err)}`,
        );
      }

      const products = search.products;

      if (!product) {
        const lines = Object.entries(products)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(
            ([name, sections]) =>
              `- ${name} (${search.countFor(name)} pages): ${sections.join(", ")}`,
          );
        return textResult(
          `HashiCorp products in the documentation catalog:\n\n${lines.join("\n")}\n\n` +
            `Call browse_hashicorp_docs(product="<name>") to see a product's sections.`,
        );
      }

      const key = product.trim().toLowerCase();
      const sections = products[key];
      if (!sections) {
        const known = Object.keys(products).sort().join(", ");
        const excluded = excludedProductName(key);
        return errorResult(
          excluded
            ? `This server does not cover ${excluded}; use web search for ` +
                `those docs. Products covered here: ${known}`
            : `Unknown product '${product}'. Known products: ${known}`,
        );
      }

      if (!section) {
        // Versions come from whichever repo backs this product's pages.
        const repo = search.repoFor(key);
        let versionLine = "";
        if (repo) {
          try {
            const versions = await api.versionMetadata(repo);
            const names = versions.map(
              (v) => `${v.version}${v.isLatest ? " (latest)" : ""}`,
            );
            if (names.length) {
              versionLine = `\n\nVersions: ${names.join(", ")}`;
            }
          } catch {
            // Version listing is a nicety; never fail the browse for it.
          }
        }
        const lines = sections.map(
          (s) => `- ${s} (${search.countFor(key, s)} pages)`,
        );
        return textResult(
          `Sections in '${key}':\n\n${lines.join("\n")}${versionLine}\n\n` +
            `Call browse_hashicorp_docs(product="${key}", section="<section>") ` +
            `to list pages.`,
        );
      }

      const sec = section.trim().toLowerCase();
      if (!sections.includes(sec)) {
        return errorResult(
          `Product '${key}' has no section '${sec}'. ` +
            `Sections: ${sections.join(", ")}`,
        );
      }

      const repo = search.repoFor(key, sec);
      if (!repo) {
        return errorResult(`Could not resolve a docs repo for '${key}/${sec}'.`);
      }

      let nav: NavNode[] = [];
      try {
        nav = await api.navData(repo, sec, version ?? "latest");
      } catch {
        // Fall through to the catalog-derived listing below.
      }

      if (nav.length) {
        const lines: string[] = [];
        renderNav(nav, key, sec, 0, lines);
        const shown = lines.slice(0, MAX_NAV_NODES);
        const more =
          lines.length > shown.length
            ? `\n\n[${lines.length - shown.length} more entries omitted]`
            : "";
        return textResult(
          `Documentation tree for ${key}/${sec}` +
            `${version ? ` (${version})` : ""}:\n\n${shown.join("\n")}${more}`,
        );
      }

      // No nav for this section -- list the known paths instead.
      const paths = search
        .pathsIn(key, sec)
        .slice(0, MAX_NAV_NODES)
        .map((e) => `- ${e.title} -- ${e.path}`);
      return textResult(
        `Pages in ${key}/${sec} (flat listing):\n\n${paths.join("\n")}`,
      );
    },
  );

  return server;
}

/** Render a nav tree as an indented outline with resolvable doc paths. */
function renderNav(
  nodes: readonly NavNode[],
  product: string,
  section: string,
  depth: number,
  out: string[],
): void {
  for (const node of nodes) {
    if (out.length > MAX_NAV_NODES * 2) return;
    const indent = "  ".repeat(depth);
    if (node.title && typeof node.path === "string") {
      const rel = node.path.replace(/^\/+|\/+$/g, "");
      const full = [product, section, rel].filter(Boolean).join("/");
      out.push(`${indent}- ${node.title} -- ${full}`);
    } else if (node.title) {
      out.push(`${indent}- ${node.title}`);
    }
    if (node.routes?.length) {
      renderNav(node.routes, product, section, depth + 1, out);
    }
  }
}
