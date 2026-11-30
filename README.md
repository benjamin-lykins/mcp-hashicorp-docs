# mcp-hashicorp-docs

An [MCP](https://modelcontextprotocol.io) server that gives AI assistants searchable access to **all** official HashiCorp product documentation — Vault, Consul, Nomad, Terraform (and Terraform Enterprise, CDK, plugin SDKs), Boundary, Packer, Vagrant, Sentinel, HCP, Validated Designs, and the Well-Architected Framework.

Roughly **5,770 pages across 27 docs repositories**, served as clean markdown straight from HashiCorp's own documentation API — no HTML scraping, no API key, no build step.

## Why this exists

HashiCorp ships several official MCP servers, but none of them answers documentation questions across products:

| Server | What it does |
|---|---|
| `hashicorp/terraform-mcp-server` | Terraform **registry** provider/module docs, HCP Terraform workspaces |
| `hashicorp/vault-mcp-server` | Live **operations** against a running Vault |
| `hashicorp/consul-mcp-server` | Live **operations** against a Consul cluster |
| **this** | **Documentation** for every HashiCorp product |

So "how does Nomad's CSI volume lifecycle work?" or "what does Vault's KV v2 page say in 1.20 vs latest?" previously meant web search and scraping. Now it's a tool call.

## Install

Requires Node 18+.

```bash
npx mcp-hashicorp-docs
```

### Claude Code

```bash
claude mcp add hashicorp-docs -- npx -y mcp-hashicorp-docs
```

### Claude Desktop / other MCP clients

Add to your `mcpServers` config:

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

## Docker

```bash
docker build -t mcp-hashicorp-docs .
docker volume create hashicorp-docs-cache
```

```json
{
  "mcpServers": {
    "hashicorp-docs": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-v", "hashicorp-docs-cache:/cache",
        "mcp-hashicorp-docs"
      ]
    }
  }
}
```

Two things matter when running this image:

- **`-i` is required, `-t` must not be used.** The server speaks JSON-RPC over stdin/stdout, so it needs stdin held open — and allocating a TTY would corrupt the protocol stream. All logging goes to stderr.
- **Mount `/cache`.** MCP clients start a fresh container per session, so without a volume every start rebuilds the catalog. Measured on this image: **1426 ms cold vs 95 ms warm** for the first tool call. The 24-hour TTL still applies, so a mounted cache refreshes itself.

The image runs as the unprivileged `node` user and needs only outbound HTTPS. It is ~269 MB, of which ~235 MB is the official `node:22-alpine` base — the Node binary alone is 120 MB — and ~31 MB is dependencies plus ~140 KB of compiled server.

## Tools

### `search_hashicorp_docs`

Ranked keyword search across every product. Returns titles, paths and URLs — not page bodies — so results stay cheap; read a page with `get_hashicorp_doc`.

| Parameter | Description |
|---|---|
| `query` | Keywords, e.g. `"vault kv v2 rotation"`. Including the product name focuses results. |
| `product` | Optional product filter: `vault`, `consul`, `nomad`, `terraform`, `boundary`, `packer`, `vagrant`, `hcp`, … |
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

On first tool call the server fetches HashiCorp's docs manifest (`/api/all-docs-paths`, ~1.2 MB) and the navigation trees for every product section (~0.4 MB, ~60 concurrent requests), building an in-memory [MiniSearch](https://github.com/lucaong/minisearch) index of ~5,770 pages with human titles. That takes about a second and is cached at `~/.cache/mcp-hashicorp-docs/` for 24 hours. Page content is always fetched live, so docs are never stale.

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
npm test                   # 68 offline unit tests, fixture-driven
npm run typecheck          # src + test + scripts
npm run check:e2e          # drives the built server over real MCP stdio
npm run check:docker       # same suite, against the container image
npm run check:live         # asserts the live API still matches expectations
npm run check:relevance    # search ranking benchmark with a regression gate
npm run inspect            # MCP Inspector UI
```

`npm test` is fully offline. The `check:*` scripts need network and are kept out of the unit suite deliberately — `check:live` doubles as a canary for upstream API changes.

## Caveats

The documentation API this server reads is the public backend behind `developer.hashicorp.com`. It needs no authentication, but it is **not a documented, versioned public API** — HashiCorp may change or move it. Everything network-facing goes through `src/api.ts`, the base URL is overridable, and a stale cache is served if the manifest becomes unreachable, so breakage should be contained and obvious. Run `npm run check:live` if results start looking wrong.

This project is not affiliated with or endorsed by HashiCorp. Documentation content belongs to HashiCorp.

## License

MIT
