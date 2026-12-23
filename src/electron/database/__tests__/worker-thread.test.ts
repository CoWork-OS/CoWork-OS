import { describe, expect, it, vi } from "vitest";
import { startDatabaseThread } from "../worker-thread";

const { start, pipe } = vi.hoisted(() => ({ start: vi.fn(), pipe: vi.fn() }));
vi.mock("worker_threads", () => ({
  Worker: class {
    stdout = { pipe };
    constructor(...args: unknown[]) {
      start(...args);
    }
  },
}));

describe("database worker output", () => {
  it.each([
    ["desktop", ["electron", "app", "--json"], false],
    ["human CLI", ["node", "/app/direct-run.js", "run"], false],
    ["Electron CLI", ["electron", "app", "--cowork-cli-direct-run", "--json"], true],
    ["Node CLI", ["node", "/app/direct-run.js", "--json"], true],
  ] as const)("routes diagnostics for %s", (_label, argv, json) => {
    const original = process.argv;
    start.mockClear();
    pipe.mockClear();
    try {
      process.argv = [...argv];
      const workerData = { dbPath: "test.db" };
      startDatabaseThread("fixture.js", workerData);
      expect(start).toHaveBeenCalledWith(
        "fixture.js",
        json ? { workerData, stdout: true } : { workerData },
      );
      if (json) expect(pipe).toHaveBeenCalledWith(process.stderr, { end: false });
      else expect(pipe).not.toHaveBeenCalled();
    } finally {
      process.argv = original;
    }
  });
});
