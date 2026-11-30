import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SERVER_NAME, SERVER_VERSION } from "../src/server.js";

const pkg = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
) as { name: string; version: string };

describe("version metadata", () => {
  // The release workflow gates on the tag matching package.json, but nothing
  // tied SERVER_VERSION to either -- so the server could report a version it
  // was not built from. Two places to edit by hand is one too many.
  it("reports the package version over MCP", () => {
    expect(SERVER_VERSION).toBe(pkg.version);
  });

  it("reports the package name over MCP", () => {
    expect(SERVER_NAME).toBe(pkg.name);
  });

  it("uses a plain semver version, as the v*.*.* tag trigger expects", () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
