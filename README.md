# mcp-hashicorp-docs

> [!IMPORTANT]
> **Unofficial project.** Not affiliated with, endorsed by, or supported by HashiCorp or IBM. It is an independent community project that reads HashiCorp's public documentation API. "HashiCorp", "Terraform", "Vault", "Consul", "Nomad", "Boundary", "Packer" and "Vagrant" are trademarks of HashiCorp; documentation content belongs to HashiCorp. For official tooling, see [HashiCorp's own MCP servers](#why-this-exists).

An [MCP](https://modelcontextprotocol.io) server that gives AI assistants searchable access to HashiCorp's official documentation for their **core products** — Terraform (including Terraform Enterprise, HCP Terraform, CDKTF and the plugin SDKs), Vault, Consul, Nomad, Boundary, Packer, Vagrant, and HCP.

Roughly **5,230 pages across 23 docs repositories**, served as clean markdown straight from HashiCorp's own documentation API — no HTML scraping, no API key, no build step.

## Why this exists

HashiCorp ships several official MCP servers, but none of them answers documentation questions across products:

| Server | What it does |
|---|---|
| `hashicorp/terraform-mcp-server` | Terraform **registry** provider/module docs, HCP Terraform workspaces |
| `hashicorp/vault-mcp-server` | Live **operations** against a running Vault |
| `hashicorp/consul-mcp-server` | Live **operations** against a Consul cluster |
| **this** | **Documentation** across the core products |

So "how does Nomad's CSI volume lifecycle work?" or "what does Vault's KV v2 page say in 1.20 vs latest?" previously meant web search and scraping. Now it's a tool call.

## Coverage

Eight products, with their page counts as of the last `check:live` run:

| Product | Pages | Sections |
|---|---|---|
| `terraform` | 1,685 | `cli`, `language`, `docs`, `enterprise`, `cloud-docs`, `plugin`, `cdktf`, `registry`, `policy`, `migrate`, `internals`, `intro`, `mcp-server`, `tfctl-cli` |
| `vault` | 946 | `docs`, `api-docs`, `cloud`, `ai` |
| `consul` | 767 | `docs`, `api-docs`, `commands` |
| `nomad` | 701 | `docs`, `api-docs`, `commands`, `plugins`, `tools`, `security`, `intro` |
| `boundary` | 472 | `docs`, `cloud` |
| `hcp` | 233 | `docs` |
| `packer` | 226 | `docs`, `plugins`, `community-plugins`, `guides`, `security` |
| `vagrant` | 204 | `docs`, `vagrant-cloud`, `vmware`, `intro` |

Managed-offering docs are included where they live under a core product's URL prefix, so `vault/cloud/*` and `boundary/cloud/*` are both covered even though they come from separate `-hcp` repositories.

**Not covered:** Sentinel, Vault Radar, HashiCorp Validated Designs, and the Well-Architected Framework (541 pages). The last two are prose guidance rather than product reference, and because ranking here matches titles and paths with no body text to disambiguate against, every extra page is a page that can outrank the real answer on an incidental word. Asking for one of these reports it as out of scope rather than as a missing page, so an assistant falls back to web search instead of retrying with spelling variants.

Covering them again is a one-line change — add the slug to `CORE_PRODUCTS` in `src/products.ts` and bump `SCHEMA_VERSION` in `src/catalog.ts` to invalidate existing caches.

## Install

### npm

```bash
claude mcp add hashicorp-docs -- npx -y mcp-hashicorp-docs
```

```json
{
  "mcpServers": {
    "hashicorp-docs": {
      "command": "npx",
      "args": ["-y", "mcp-hashicorp-docs"]
    }
  }
}
```

Requires Node 18+. Published from CI with [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so the registry records which workflow run and commit built the tarball.

### Container image

Published to GitHub Container Registry on every release tag:

```bash
docker pull ghcr.io/benjamin-lykins/mcp-hashicorp-docs:0.1.1
docker volume create hashicorp-docs-cache
```

| Tag | Tracks |
|---|---|
| `0.1.1` | One exact release — pin this |
| `0.1` | Latest patch of that minor |
| `latest` | Most recent release |

Images are built for `linux/amd64` and `linux/arm64`.

#### Claude Code

```bash
claude mcp add hashicorp-docs -- \
  docker run -i --rm -v hashicorp-docs-cache:/cache \
  ghcr.io/benjamin-lykins/mcp-hashicorp-docs:0.1.1
```

#### Claude Desktop / other MCP clients

Add to your `mcpServers` config:

```json
{
  "mcpServers": {
    "hashicorp-docs": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-v", "hashicorp-docs-cache:/cache",
        "ghcr.io/benjamin-lykins/mcp-hashicorp-docs:0.1.1"
      ]
    }
  }
}
```

Two things matter when running this image:

- **`-i` is required, `-t` must not be used.** The server speaks JSON-RPC over stdin/stdout, so it needs stdin held open — and allocating a TTY would corrupt the protocol stream. All logging goes to stderr.
- **Mount `/cache`.** MCP clients start a fresh container per session, so without a volume every start rebuilds the catalog. Measured on this image: **1426 ms cold vs 95 ms warm** for the first tool call. The 24-hour TTL still applies, so a mounted cache refreshes itself.

The image runs as the unprivileged `node` user and needs only outbound HTTPS. It is ~269 MB, of which ~235 MB is the official `node:22-alpine` base — the Node binary alone is 120 MB — and ~31 MB is dependencies plus ~140 KB of compiled server.

### From source

```bash
git clone https://github.com/benjamin-lykins/mcp-hashicorp-docs.git
cd mcp-hashicorp-docs
npm install && npm run build
```

Then point your client at the built entrypoint:

```json
{
  "mcpServers": {
    "hashicorp-docs": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-hashicorp-docs/dist/index.js"]
    }
  }
}
```

You can also build the image yourself with `npm run docker:build`.

## Tools

### `search_hashicorp_docs`

Ranked keyword search across all covered products. Returns titles, paths and URLs — not page bodies — so results stay cheap; read a page with `get_hashicorp_doc`.

| Parameter | Description |
|---|---|
| `query` | Keywords, e.g. `"vault kv v2 rotation"`. Including the product name focuses results. |
| `product` | Optional product filter, one of: `boundary`, `consul`, `hcp`, `nomad`, `packer`, `terraform`, `vagrant`, `vault` |
| `kind` | Optional page type: `doc` (guides/concepts), `cli` (command reference), `api` (HTTP API reference), `all` |
| `limit` | Max results, 1–50, default 10 |

### `get_hashicorp_doc`

Fetches one page as markdown.

| Parameter | Description |
|---|---|
| `path` | A path from search (`vault/docs/secrets/kv/kv-v2`) or a pasted `developer.hashicorp.com` URL |
| `version` | Optional product version, e.g. `v1.20.x`. Defaults to latest. |

Given a path that doesn't exist, it returns the closest matches rather than a bare error.

### `browse_hashicorp_docs`

Structural navigation, for when you want to see what exists rather than search for a keyword.

| Arguments | Returns |
|---|---|
| *(none)* | All products with page counts and sections |
| `product` | That product's sections plus its available versions |
| `product` + `section` | The section's page tree with resolvable paths |

## How it works

On first tool call the server fetches HashiCorp's docs manifest (`/api/all-docs-paths`, ~1.2 MB), drops the entries outside the covered products, and fetches the navigation trees for the remaining product sections (~0.4 MB, concurrent), building an in-memory [MiniSearch](https://github.com/lucaong/minisearch) index of ~5,230 pages with human titles. That takes under a second and is cached at `~/.cache/mcp-hashicorp-docs/` for 24 hours. Page content is always fetched live, so docs are never stale.

Ranking notes, since there is no body text to match on:

- Titles are boosted over path words; paths are tokenized on `/`, `-` and digit boundaries so `kv-v2` matches "kv v2".
- Section index pages get a mild boost over their children — `vault/docs/secrets/transit` usually beats `…/transit/envelope-encryption` unless the query names the specific topic.
- Naming a product in the query keeps results inside it, so "vault database credentials" doesn't surface a Terraform page titled "Vault-backed credentials".
- Hits scoring below 25% of the top hit are dropped, so a query that shares one incidental word with a page returns nothing rather than junk.

**Relevance ceiling.** Search matches titles and paths, not page bodies. Concrete lookups ("consul acl token create", "terraform for_each") land first-hit; vocabulary-mismatch questions can miss — e.g. "vault dynamic database credentials" ranks the LDAP dynamic-credentials page above `vault/docs/secrets/databases`, whose title is just "Databases". On a 16-query benchmark (`npm run check:relevance`) the current ranking is 12/16 top-1 and 15/16 top-5.

## Configuration

| Environment variable | Purpose |
|---|---|
| `HASHICORP_DOCS_API_URL` | Override the docs API base URL |
| `HASHICORP_DOCS_CACHE_DIR` | Override the catalog cache directory |

## Development

```bash
npm install
npm run build
npm test                   # 86 offline unit tests, fixture-driven
npm run typecheck          # src + test + scripts
npm run check:e2e          # drives the built server over real MCP stdio
npm run check:docker       # same suite, against the container image
npm run check:live         # asserts the live API still matches expectations
npm run check:relevance    # search ranking benchmark with a regression gate
npm run inspect            # MCP Inspector UI
```

`npm test` is fully offline. The `check:*` scripts need network and are kept out of the unit suite deliberately — `check:live` doubles as a canary for upstream API changes, and asserts every covered product still has a plausible page count, since filtering on URL prefix means a prefix rename upstream would otherwise drop a product's pages silently.

### CI

[`ci.yml`](.github/workflows/ci.yml) runs on pushes to `main` and on pull requests, in two jobs:

| Job | What | Why separate |
|---|---|---|
| `unit` | Typecheck + 86 offline unit tests | Deterministic and fast — this is the job that tells you a change is wrong |
| `e2e` | MCP stdio suite against the local build *and* the container image | Queries HashiCorp's live API, so a failure can mean upstream changed rather than this repo breaking |

### Releasing

Pushing a `v*.*.*` tag triggers [`.github/workflows/publish.yml`](.github/workflows/publish.yml), which typechecks, runs the unit tests, runs the e2e suite over MCP stdio against the local build, then builds the image and runs that **same e2e suite against the image itself** before pushing anything. A tag that fails any of it publishes neither the image nor the npm package.

npm publishing uses [trusted publishing](https://docs.npmjs.com/trusted-publishers) over OIDC, so there is no npm token stored in this repository. The npm step is idempotent — re-dispatching an already-published version skips it rather than failing.

```bash
# package.json version must already match the tag; the workflow enforces it
git tag -a v0.2.0 -m "v0.2.0" && git push origin v0.2.0
```

To publish a tag created before this workflow existed, or to re-publish one, dispatch it manually — it checks out the tag you name rather than the ref it was dispatched from:

```bash
gh workflow run publish.yml -f tag=v0.1.0
```

Note that the publish path depends on HashiCorp's docs API being reachable, since the e2e suite queries it. That is the intended trade: better a delayed release than one that ships an image unable to answer a query.

## Caveats

The documentation API this server reads is the public backend behind `developer.hashicorp.com`. It needs no authentication, but it is **not a documented, versioned public API** — HashiCorp may change or move it. Everything network-facing goes through `src/api.ts`, the base URL is overridable, and a stale cache is served if the manifest becomes unreachable, so breakage should be contained and obvious. Run `npm run check:live` if results start looking wrong.

As noted at the top, this is an unofficial project with no affiliation to HashiCorp or IBM, and it carries no warranty or support commitment. Documentation content belongs to HashiCorp and is served unmodified; this server adds only search and retrieval.

## License

[MIT](LICENSE), covering the server software only. See [NOTICE](NOTICE) for the trademark and documentation-ownership terms.
