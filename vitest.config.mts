import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["tests/helpers/isolate-user-data.ts"],
    // Keep the full suite within native-resource and shared-state limits in CI.
    maxWorkers: 4,
    include: [
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
      include: ["src/electron/security/**/*.ts", "src/shared/types.ts"],
    },
    // CI runners (macOS ones especially) run real SQLite, sandbox and worker tests several
    // times slower than a laptop. Laptops stall too: in a full run on a Mac with Microsoft
    // Defender, which checks files as they are opened, a 6 ms file test took over 10 seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
