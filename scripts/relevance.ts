/**
 * Relevance smoke test for the path/title ranking.
 *
 * Title+path ranking has a real ceiling (there is no body text to match on),
 * so this records where we actually land on realistic queries. Run with:
 *   npx tsx scripts/relevance.ts
 */
import { loadCatalog } from "../src/catalog.js";
import { DocSearch } from "../src/search.js";
import type { DocKind } from "../src/types.js";

interface Case {
  query: string;
  /** Any one of these counts as correct -- several queries have more than
   *  one defensible best answer (e.g. an overview page vs a use-case page). */
  expect: string[];
  product?: string;
  kind?: DocKind;
}

const CASES: Case[] = [
  { query: "vault kv v2 secret rotation", expect: ["vault/docs/secrets/kv/kv-v2"] },
  { query: "consul acl token create", expect: ["consul/commands/acl/token/create"], kind: "cli" },
  { query: "nomad scheduling concepts", expect: ["nomad/docs/concepts/scheduling"] },
  { query: "terraform plugin framework", expect: ["terraform/plugin/framework"] },
  { query: "vault transit encryption", expect: ["vault/docs/secrets/transit"] },
  { query: "nomad job specification", expect: ["nomad/docs/job-specification"] },
  { query: "packer build command", expect: ["packer/docs/commands/build"], kind: "cli" },
  { query: "boundary session recording", expect: ["boundary/docs/session-recording"] },
  { query: "terraform enterprise teams api", expect: ["terraform/enterprise/api-docs/teams"], kind: "api" },
  { query: "vault auth approle", expect: ["vault/docs/auth/approle"] },
  {
    query: "consul service mesh",
    expect: ["consul/docs/connect", "consul/docs/use-case/service-mesh"],
  },
  { query: "terraform for_each meta argument", expect: ["terraform/language/meta-arguments/for_each"] },
  { query: "nomad csi volume lifecycle", expect: ["nomad/docs/stateful-workloads/csi-volumes"] },
  { query: "vault dynamic database credentials", expect: ["vault/docs/secrets/databases"] },
  { query: "packer hcl2 variables", expect: ["packer/docs/templates/hcl_templates/variables"] },
  { query: "vagrant provisioning shell", expect: ["vagrant/docs/provisioning/shell"] },
];

const catalog = await loadCatalog();
const search = new DocSearch(catalog);
console.log(`index: ${search.size} docs\n`);

let top1 = 0;
let top5 = 0;
let miss = 0;

for (const c of CASES) {
  const opts: { limit: number; product?: string; kind?: DocKind } = { limit: 10 };
  if (c.product) opts.product = c.product;
  if (c.kind) opts.kind = c.kind;

  const hits = search.search(c.query, opts);
  const rank = hits.findIndex((h) => c.expect.includes(h.path));
  const label =
    rank === 0 ? "TOP1" : rank > 0 && rank < 5 ? `top5(#${rank + 1})` : rank >= 5 ? `#${rank + 1}` : "MISS";
  if (rank === 0) top1++;
  else if (rank > 0 && rank < 5) top5++;
  else miss++;

  console.log(`${label.padEnd(10)} ${c.query}`);
  if (rank !== 0) {
    console.log(`           want: ${c.expect.join(" | ")}`);
    console.log(`           got:  ${hits.slice(0, 3).map((h) => h.path).join("\n                 ") || "(nothing)"}`);
  }
}

console.log(
  `\ntop1 ${top1}/${CASES.length}  top5 ${top1 + top5}/${CASES.length}  miss ${miss}/${CASES.length}`,
);

// Baseline measured when the ranking was tuned. Treat a drop as a
// regression; an improvement is welcome, just raise these numbers.
const BASELINE_TOP1 = 12;
const BASELINE_TOP5 = 15;
if (top1 < BASELINE_TOP1 || top1 + top5 < BASELINE_TOP5) {
  console.error(
    `\nREGRESSION: expected top1 >= ${BASELINE_TOP1} and top5 >= ${BASELINE_TOP5}`,
  );
  process.exit(1);
}
console.log("OK: ranking at or above baseline.");
