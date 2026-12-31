import os from "node:os";
import { defineConfig } from "vitest/config";
import { useQaTemp } from "./scripts/qa/qa-temp.mjs";

// The workers inherit TMPDIR. CI's Macs use the folder too, so that a test that fails only there
// fails in CI.
useQaTemp({ ci: false });

// CI stays at 4 workers to keep the full suite within its native-resource and shared-state
// limits. Elsewhere use half the cores, from 4 up to 8: on a 16-core Mac, 8 workers took about
// half the time of 4.
const maxWorkers = process.env.CI
  ? 4
  : Math.min(8, Math.max(4, Math.floor(os.availableParallelism() / 2)));

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["tests/helpers/isolate-user-data.ts"],
    maxWorkers,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tests/**/*.test.ts", "tests/**/*.test.tsx"],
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
