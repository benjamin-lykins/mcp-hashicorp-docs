import { describe, expect, it } from "vitest";
import {
  CORE_PRODUCTS,
  CORE_PRODUCT_SLUGS,
  CORE_PRODUCTS_TEXT,
  excludedProductName,
  isCoreProduct,
} from "../src/products.js";

describe("isCoreProduct", () => {
  it("accepts every covered product", () => {
    for (const product of CORE_PRODUCTS) {
      expect(isCoreProduct(product)).toBe(true);
    }
  });

  it("rejects the products this server deliberately skips", () => {
    for (const product of [
      "sentinel",
      "vault-radar",
      "validated-designs",
      "well-architected-framework",
    ]) {
      expect(isCoreProduct(product)).toBe(false);
    }
  });

  it("does not treat a prefix of a covered product as covered", () => {
    // `vault-radar` must not slip through on the strength of `vault`.
    expect(isCoreProduct("vault-radar")).toBe(false);
    expect(isCoreProduct("terraform-enterprise")).toBe(false);
  });
});

describe("excludedProductName", () => {
  it("names a known-but-excluded product", () => {
    expect(excludedProductName("sentinel")).toBe("Sentinel");
    expect(excludedProductName("vault-radar")).toBe("Vault Radar");
  });

  it("returns null for a covered product", () => {
    expect(excludedProductName("vault")).toBeNull();
  });

  it("returns null for an unrecognized product", () => {
    expect(excludedProductName("not-a-product")).toBeNull();
  });
});

describe("product prose", () => {
  // The description text is what a model reads to decide whether to call this
  // server at all, so it must not advertise or omit a product by accident.
  it("mentions every covered product", () => {
    const text = CORE_PRODUCTS_TEXT.toLowerCase();
    for (const product of CORE_PRODUCTS) {
      expect(text).toContain(product);
    }
  });

  it("mentions no excluded product", () => {
    const text = CORE_PRODUCTS_TEXT.toLowerCase();
    for (const product of ["sentinel", "radar", "validated", "architected"]) {
      expect(text).not.toContain(product);
    }
  });

  it("lists every covered product as a quoted slug", () => {
    for (const product of CORE_PRODUCTS) {
      expect(CORE_PRODUCT_SLUGS).toContain(`'${product}'`);
    }
  });
});
