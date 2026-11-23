import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Unit tests only -- fully offline, driven by fixtures in test/.
    // Network-backed checks live in scripts/ (live-check, relevance, e2e).
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
