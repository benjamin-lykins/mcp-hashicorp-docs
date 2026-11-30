import type { ManifestEntry, NavNode } from "../src/types.js";

/**
 * Real manifest entries captured from `/api/all-docs-paths`.
 *
 * These are the shapes that broke a naive `itemPath`-based derivation: an
 * extra `content/` directory, a repo slug that differs from the URL prefix,
 * a bare (non-`vX.Y.x`) version directory, and a product whose URL omits the
 * section segment.
 *
 * All of these are under covered products, so `buildCatalog` keeps every one.
 * See `EXCLUDED_ENTRY` for the out-of-scope case.
 */
export const MANIFEST: ManifestEntry[] = [
  {
    // extra `content/` dir; repo == url prefix
    path: "boundary/docs/client-cache",
    itemPath: "content/boundary/v1.1.x/content/docs/client-cache/index.mdx",
    last_modified: "2025-11-18T17:04:41-05:00",
  },
  {
    // repo slug differs from the URL prefix, and the section is `plugin`
    path: "terraform/plugin/framework",
    itemPath:
      "content/terraform-plugin-framework/v1.18.x/docs/plugin/framework/index.mdx",
    last_modified: "2026-03-05T16:12:44.000Z",
  },
  {
    // `vault-hcp` repo serving pages under the `vault` URL prefix
    path: "vault/cloud/logs-metrics/elasticsearch/logs",
    itemPath:
      "content/vault-hcp/docs/cloud/logs-metrics/elasticsearch/logs.mdx",
    last_modified: "2026-01-10T10:00:00.000Z",
  },
  {
    // bare `2.1.x` version directory, no leading `v`
    path: "terraform/enterprise/api-docs/teams",
    itemPath:
      "content/terraform-enterprise/2.1.x/docs/enterprise/api-docs/teams.mdx",
    last_modified: "2026-02-20T09:00:00.000Z",
  },
  {
    path: "vagrant/vagrant-cloud/boxes/using",
    itemPath: "content/vagrant/v2.4.9/content/vagrant-cloud/boxes/using.mdx",
    last_modified: "2025-09-01T09:00:00.000Z",
  },
  {
    path: "consul/commands/acl/token/create",
    itemPath: "content/consul/v2.1.x/content/commands/acl/token/create.mdx",
    last_modified: "2026-04-02T18:16:46.000Z",
  },
  {
    path: "vault/api-docs/secret/kv/kv-v2",
    itemPath: "content/vault/v2.x/content/api-docs/secret/kv/kv-v2.mdx",
    last_modified: "2026-03-01T09:00:00.000Z",
  },
  {
    path: "vault/docs/secrets/kv/kv-v2",
    itemPath: "content/vault/v2.x/content/docs/secrets/kv/kv-v2.mdx",
    last_modified: "2026-03-01T09:00:00.000Z",
  },
];

/**
 * An entry under a product this server does not cover.
 *
 * Doubles as the odd-shape case where the URL has no `docs` segment but the
 * content API expects one -- `deriveEntry` must not invent that segment.
 */
export const EXCLUDED_ENTRY: ManifestEntry = {
  path: "well-architected-framework/define-and-automate-processes/automate/packaging",
  itemPath:
    "content/well-architected-framework/docs/docs/define-and-automate-processes/automate/packaging.mdx",
  last_modified: "2026-04-01T09:00:00.000Z",
};

/** Same URL from two source files -- an upstream duplicate the API returns. */
export const DUPLICATE_PAIR: ManifestEntry[] = [
  {
    path: "consul/docs/reference/agent/telemetry",
    itemPath:
      "content/consul/v2.1.x/content/docs/reference/agent/telemetry/index.mdx",
    last_modified: "2026-04-07T22:50:33.000Z",
  },
  {
    path: "consul/docs/reference/agent/telemetry",
    itemPath: "content/consul/v2.1.x/content/docs/reference/agent/telemetry.mdx",
    last_modified: "2026-04-02T18:16:46.000Z",
  },
];

/** Nav shape as returned for a product section, including a generic title. */
export const VAULT_DOCS_NAV: NavNode[] = [
  {
    title: "Secrets engines",
    routes: [
      { title: "Overview", path: "secrets" },
      {
        title: "Key/Value",
        routes: [
          { title: "KV v2", path: "secrets/kv/kv-v2" },
          { title: "Overview", path: "secrets/kv" },
        ],
      },
    ],
  },
  { title: "Divider only" },
];
