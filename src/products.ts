/**
 * The HashiCorp products this server serves documentation for.
 *
 * The upstream manifest carries four more top-level products that are
 * deliberately excluded: `sentinel`, `vault-radar`, `validated-designs` and
 * `well-architected-framework`. The last two are prose guidance rather than
 * product documentation, and all four dilute search: path-and-title ranking
 * has no body text to disambiguate with, so a page that merely shares a word
 * with the query competes with the real answer. Dropping them removes 541
 * pages of that competition.
 *
 * Note that this filters on the *URL prefix*, not the content-API repo, so
 * managed-offering docs stay in scope where they live under a core product's
 * prefix -- `vault/cloud/*` (repo `vault-hcp`) and `boundary/cloud/*` (repo
 * `boundary-hcp`) are both kept.
 */
export const CORE_PRODUCTS = [
  "boundary",
  "consul",
  "hcp",
  "nomad",
  "packer",
  "terraform",
  "vagrant",
  "vault",
] as const;

export type CoreProduct = (typeof CORE_PRODUCTS)[number];

const CORE = new Set<string>(CORE_PRODUCTS);

/** Whether a URL-prefix product segment is in scope for this server. */
export function isCoreProduct(product: string): boolean {
  return CORE.has(product);
}

/**
 * Products the upstream manifest has that we intentionally skip.
 *
 * Only used to tell a caller "deliberately out of scope" instead of
 * "unknown product" -- without that, a model asking for Sentinel reads the
 * rejection as a typo and retries with spelling variants.
 */
const EXCLUDED: Record<string, string> = {
  sentinel: "Sentinel",
  "vault-radar": "Vault Radar",
  "validated-designs": "HashiCorp Validated Designs",
  "well-architected-framework": "the Well-Architected Framework",
};

/** Display name if `product` is a known-but-excluded product, else null. */
export function excludedProductName(product: string): string | null {
  return EXCLUDED[product] ?? null;
}

/**
 * The same list as prose, for tool descriptions.
 *
 * Kept next to `CORE_PRODUCTS` so the text a model reads and the filter the
 * catalog applies cannot drift apart.
 */
export const CORE_PRODUCTS_TEXT =
  "Terraform (including Terraform Enterprise, HCP Terraform, CDKTF and the " +
  "plugin SDKs), Vault, Consul, Nomad, Boundary, Packer, Vagrant, and HCP";

/** Quoted slug list, e.g. `'boundary', 'consul', ...`. */
export const CORE_PRODUCT_SLUGS = CORE_PRODUCTS.map((p) => `'${p}'`).join(", ");
