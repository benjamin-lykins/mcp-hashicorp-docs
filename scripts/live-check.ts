/**
 * Live regression check against the real Unified Docs API.
 *
 * Not part of `npm test` -- it needs network and takes a few seconds. Run it
 * when you suspect HashiCorp changed the API:  npx tsx scripts/live-check.ts
 *
 * Exits non-zero if coverage drops below the thresholds recorded here, which
 * are the numbers measured when this server was written.
 */
import { DocsApi, mapLimit } from "../src/api.js";
import { buildCatalog } from "../src/catalog.js";
import { CORE_PRODUCTS } from "../src/products.js";
import { fetchDoc } from "../src/resolve.js";

// Measured at 5236 entries across the eight covered products.
const MIN_ENTRIES = 4800;
const MIN_TITLED_RATIO = 0.85;
// Fetches go through `fetchDoc`, the same path the server uses, so its
// fallbacks count -- every sampled doc is expected to resolve.
const MIN_FETCH_SUCCESS = 1;
const DOCS_PER_REPO = 3;

const api = new DocsApi();

console.log("building catalog from live API...");
const t0 = Date.now();
const catalog = await buildCatalog({ api });
const buildMs = Date.now() - t0;

const titled = catalog.entries.filter((e) => e.titled).length;
const titledRatio = titled / catalog.entries.length;
const kinds = catalog.entries.reduce<Record<string, number>>((acc, e) => {
  acc[e.kind] = (acc[e.kind] ?? 0) + 1;
  return acc;
}, {});

console.log(`  built in ${buildMs}ms`);
console.log(`  entries:  ${catalog.entries.length}`);
console.log(
  `  titled:   ${titled} (${(titledRatio * 100).toFixed(1)}%)`,
);
console.log(`  kinds:    ${JSON.stringify(kinds)}`);
console.log(`  products: ${Object.keys(catalog.products).length}`);
console.log(`  repos:    ${catalog.repos.length}`);
for (const product of Object.keys(catalog.products).sort()) {
  const count = catalog.entries.filter((e) => e.product === product).length;
  console.log(`    ${product.padEnd(12)} ${count}`);
}

// Stratified sample: a few docs spread across every repo.
const byRepo = new Map<string, typeof catalog.entries>();
for (const e of catalog.entries) {
  const list = byRepo.get(e.repo) ?? [];
  list.push(e);
  byRepo.set(e.repo, list);
}
const sample = [...byRepo.values()].flatMap((list) =>
  Array.from({ length: DOCS_PER_REPO }, (_, i) =>
    list[Math.floor((list.length - 1) * (i / Math.max(1, DOCS_PER_REPO - 1)))],
  ).filter((e): e is NonNullable<typeof e> => Boolean(e)),
);

console.log(`\nfetching ${sample.length} docs across ${byRepo.size} repos...`);
const failures: string[] = [];
let ok = 0;
let bytes = 0;

await mapLimit(sample, 16, async (entry) => {
  try {
    const doc = await fetchDoc(api, entry);
    if (!doc.markdownSource?.length) {
      failures.push(`empty  ${entry.repo}  ${entry.docPath}`);
      return;
    }
    ok++;
    bytes += doc.markdownSource.length;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    failures.push(`${msg}  ${entry.repo}  ${entry.docPath}`);
  }
});

const successRatio = ok / sample.length;
console.log(
  `  fetched ${ok}/${sample.length} (${(successRatio * 100).toFixed(1)}%), avg ${Math.round(bytes / Math.max(1, ok))}B`,
);
if (failures.length) {
  console.log("\nfailures:");
  for (const f of failures.slice(0, 25)) console.log(`  ${f}`);
  if (failures.length > 25) {
    console.log(`  ...and ${failures.length - 25} more`);
  }
}

const problems: string[] = [];
if (catalog.entries.length < MIN_ENTRIES) {
  problems.push(`entries ${catalog.entries.length} < ${MIN_ENTRIES}`);
}

// The catalog filters on product URL prefix, so a prefix rename upstream
// would silently drop that product's pages instead of erroring. Every
// covered product must still be present with a plausible page count.
const MIN_PAGES_PER_PRODUCT = 50;
for (const product of CORE_PRODUCTS) {
  const count = catalog.entries.filter((e) => e.product === product).length;
  if (count < MIN_PAGES_PER_PRODUCT) {
    problems.push(
      `product '${product}' has ${count} pages (< ${MIN_PAGES_PER_PRODUCT}) ` +
        `-- renamed upstream, or no longer published?`,
    );
  }
}
if (titledRatio < MIN_TITLED_RATIO) {
  problems.push(
    `titled ratio ${titledRatio.toFixed(3)} < ${MIN_TITLED_RATIO}`,
  );
}
if (successRatio < MIN_FETCH_SUCCESS) {
  problems.push(
    `fetch success ${successRatio.toFixed(3)} < ${MIN_FETCH_SUCCESS}`,
  );
}

if (problems.length) {
  console.error(`\nFAIL:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
console.log("\nOK: live API matches expected shape.");
