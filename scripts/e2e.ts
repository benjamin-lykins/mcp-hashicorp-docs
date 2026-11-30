/**
 * End-to-end check: drives the server as a real MCP client over stdio.
 *
 *   npm run build && npx tsx scripts/e2e.ts        # the local build
 *   npx tsx scripts/e2e.ts --docker                # the container image
 *
 * This exercises the actual protocol path -- tool registration, schema
 * validation, and every tool's happy and unhappy branch. Running it against
 * both targets means the same suite validates both packagings.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const useDocker = process.argv.includes("--docker");
const image = process.env.E2E_IMAGE ?? "mcp-hashicorp-docs:latest";

// `-i` keeps stdin open for the protocol; no `-t`, which would corrupt it.
const command = useDocker ? "docker" : process.execPath;
const args = useDocker
  ? ["run", "-i", "--rm", image]
  : ["dist/index.js"];

console.log(`target: ${command} ${args.join(" ")}\n`);
const transport = new StdioClientTransport({ command, args });
const client = new Client({ name: "e2e", version: "0.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(`tools: ${tools.map((t) => t.name).join(", ")}\n`);

let failures = 0;

function check(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` -- ${detail}` : ""}`);
  if (!ok) failures++;
}

async function call(
  name: string,
  args: Record<string, unknown>,
): Promise<{ text: string; isError: boolean }> {
  const res = (await client.callTool({ name, arguments: args })) as {
    content?: { type: string; text?: string }[];
    isError?: boolean;
  };
  const text = (res.content ?? [])
    .map((c) => c.text ?? "")
    .join("\n");
  return { text, isError: Boolean(res.isError) };
}

check(
  "three tools registered",
  tools.length === 3,
  `got ${tools.length}: ${tools.map((t) => t.name).join(",")}`,
);

// --- search ---------------------------------------------------------------
{
  const { text } = await call("search_hashicorp_docs", {
    query: "vault kv v2 secret rotation",
  });
  check(
    "search finds vault kv-v2",
    text.includes("vault/docs/secrets/kv/kv-v2"),
    text.split("\n")[0],
  );
}
{
  const { text } = await call("search_hashicorp_docs", {
    query: "consul acl token create",
    kind: "cli",
  });
  check(
    "search kind=cli finds consul command",
    text.includes("consul/commands/acl/token/create"),
  );
  check("search kind=cli excludes api pages", !text.includes("/api-docs/"));
}
{
  const { text } = await call("search_hashicorp_docs", {
    query: "scheduling",
    product: "nomad",
    limit: 5,
  });
  const paths = [...text.matchAll(/path: (\S+)/g)].map((m) => m[1] as string);
  check(
    "product filter restricts to nomad",
    paths.length > 0 && paths.every((p) => p.startsWith("nomad/")),
    `${paths.length} hits`,
  );
  check("limit respected", paths.length <= 5, `${paths.length} hits`);
}
{
  const { text } = await call("search_hashicorp_docs", {
    query: "qqqqqqq",
  });
  check(
    "no-results message lists products",
    text.includes("No results") && text.includes("vault"),
  );
}
{
  const { text } = await call("search_hashicorp_docs", {
    query: "policy enforcement",
    product: "sentinel",
  });
  check(
    "search on an excluded product says so",
    text.includes("does not cover") && text.includes("Sentinel"),
    text.split("\n")[0],
  );
}

// --- get ------------------------------------------------------------------
{
  const { text, isError } = await call("get_hashicorp_doc", {
    path: "vault/docs/secrets/kv/kv-v2",
  });
  check("get returns markdown", !isError && text.length > 500, `${text.length} chars`);
  check("get includes url metadata", text.includes("developer.hashicorp.com"));
}
{
  const { text, isError } = await call("get_hashicorp_doc", {
    path: "vault/docs/secrets/kv/kv-v2",
    version: "v1.20.x",
  });
  check(
    "get honours pinned version",
    !isError && text.includes("version: v1.20.x"),
    text.split("\n").find((l) => l.startsWith("- version")),
  );
}
{
  const { text, isError } = await call("get_hashicorp_doc", {
    path: "https://developer.hashicorp.com/nomad/docs/concepts/scheduling",
  });
  check("get accepts a pasted full URL", !isError && text.length > 300);
}
{
  // Served by the `vault-hcp` repo under the `vault` URL prefix: confirms the
  // product filter keys on the prefix, not on the backing repo slug.
  const { text, isError } = await call("search_hashicorp_docs", {
    query: "vault cloud logs metrics",
    product: "vault",
  });
  check(
    "managed-offering pages under a core prefix are kept",
    text.includes("vault/cloud/"),
    isError ? text.slice(0, 120) : text.split("\n")[0],
  );
}
{
  const { text, isError } = await call("get_hashicorp_doc", {
    path: "well-architected-framework/define-and-automate-processes/automate/packaging",
  });
  check(
    "excluded product is reported as out of scope, not as a typo",
    isError && text.includes("does not cover") && !text.includes("Closest"),
    text.split("\n")[0],
  );
}
{
  const { text, isError } = await call("get_hashicorp_doc", {
    path: "vault/docs/this-page-does-not-exist",
  });
  check(
    "bad path suggests alternatives",
    isError && text.includes("Closest matches"),
    text.split("\n")[0],
  );
}

// --- browse ---------------------------------------------------------------
{
  const { text } = await call("browse_hashicorp_docs", {});
  check(
    "browse with no args lists products",
    text.includes("vault") && text.includes("nomad") && text.includes("packer"),
  );
}
{
  const { text } = await call("browse_hashicorp_docs", { product: "nomad" });
  const hasSections = ["docs", "commands", "api-docs", "tools", "plugins"].every(
    (s) => text.includes(s),
  );
  check("browse nomad lists expected sections", hasSections);
  check("browse nomad lists versions", /Versions: /.test(text));
}
{
  const { text } = await call("browse_hashicorp_docs", {
    product: "vault",
    section: "api-docs",
  });
  check(
    "browse section returns a tree with paths",
    text.includes("vault/api-docs/"),
    `${text.split("\n").length} lines`,
  );
}
{
  const { text, isError } = await call("browse_hashicorp_docs", {
    product: "not-a-product",
  });
  check("unknown product is a clean error", isError && text.includes("Known products"));
}
{
  const { text } = await call("browse_hashicorp_docs", {});
  const excluded = ["sentinel", "vault-radar", "validated-designs", "well-architected"];
  const leaked = excluded.filter((p) => text.includes(p));
  check(
    "browse lists no excluded product",
    leaked.length === 0,
    leaked.length ? `leaked: ${leaked.join(",")}` : "",
  );
  const covered = ["boundary", "consul", "hcp", "nomad", "packer", "terraform", "vagrant", "vault"];
  const missing = covered.filter((p) => !new RegExp(`^- ${p} `, "m").test(text));
  check(
    "browse lists all eight covered products",
    missing.length === 0,
    missing.length ? `missing: ${missing.join(",")}` : "",
  );
}
{
  const { text, isError } = await call("browse_hashicorp_docs", {
    product: "sentinel",
  });
  check(
    "excluded product browse explains it is out of scope",
    isError && text.includes("does not cover") && text.includes("Sentinel"),
    text.split("\n")[0],
  );
}

await client.close();

console.log(failures === 0 ? "\nAll e2e checks passed." : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
