import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_BASE_URL, DocsApi, DocsApiError, mapLimit } from "../src/api.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DocsApi", () => {
  it("unwraps the result envelope", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ result: ["vault", "consul"] }));

    const api = new DocsApi({ retries: 0 });
    await expect(api.supportedProducts()).resolves.toEqual(["vault", "consul"]);
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `${DEFAULT_BASE_URL}/api/supported-products`,
    );
  });

  it("treats a 404 inside a 200 envelope as not found", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ meta: { status_code: 404, status_text: "Not Found" } }),
    );
    const api = new DocsApi({ retries: 0 });
    await expect(api.doc("vault", "docs/nope")).rejects.toMatchObject({
      name: "DocsApiError",
      status: 404,
    });
  });

  it("throws when the envelope has no result", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ meta: { status_code: 200 } }),
    );
    const api = new DocsApi({ retries: 0 });
    await expect(api.supportedProducts()).rejects.toThrow("no `result` field");
  });

  it("does not retry a 4xx", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({}, 404));
    const api = new DocsApi({ retries: 3 });
    await expect(api.allDocsPaths()).rejects.toMatchObject({ status: 404 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx and succeeds", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({ result: [] }));
    const api = new DocsApi({ retries: 2 });
    await expect(api.allDocsPaths()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a network error then gives up with a DocsApiError", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new TypeError("network down"));
    const api = new DocsApi({ retries: 1 });
    await expect(api.allDocsPaths()).rejects.toThrow(DocsApiError);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("accepts navData as a bare array or under navData", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ result: { navData: [{ title: "A", path: "a" }] } }),
    );
    const api = new DocsApi({ retries: 0 });
    await expect(api.navData("vault", "docs")).resolves.toEqual([
      { title: "A", path: "a" },
    ]);

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ result: [{ title: "B", path: "b" }] }),
    );
    await expect(api.navData("vault", "docs")).resolves.toEqual([
      { title: "B", path: "b" },
    ]);
  });

  it("builds multi-segment doc URLs without escaping separators", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ result: { markdownSource: "x" } }));
    const api = new DocsApi({ retries: 0 });
    await api.doc("vault", "docs/secrets/kv/kv-v2", "v1.20.x");
    expect(fetchMock.mock.calls[0]![0]).toBe(
      `${DEFAULT_BASE_URL}/api/content/vault/doc/v1.20.x/docs/secrets/kv/kv-v2`,
    );
  });

  it("honours a base URL override", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ result: [] }));
    const api = new DocsApi({ baseUrl: "https://example.test/", retries: 0 });
    await api.allDocsPaths();
    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://example.test/api/all-docs-paths",
    );
  });

  it("flags not-found errors", () => {
    expect(new DocsApiError("x", 404, "u").isNotFound).toBe(true);
    expect(new DocsApiError("x", 500, "u").isNotFound).toBe(false);
  });
});

describe("mapLimit", () => {
  it("preserves input order", async () => {
    const out = await mapLimit([1, 2, 3, 4, 5], 2, async (n) => n * 2);
    expect(out).toEqual([2, 4, 6, 8, 10]);
  });

  it("turns a rejection into null without failing the batch", async () => {
    const out = await mapLimit([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error("boom");
      return n;
    });
    expect(out).toEqual([1, null, 3]);
  });

  it("never exceeds the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    await mapLimit(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 1));
      active--;
      return 0;
    });
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("handles an empty input", async () => {
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });
});
