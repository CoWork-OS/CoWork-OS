import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../main";

// Never start the real prune runner from a test.
vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(spawn).mockReset();
});

function captureStderr(): () => string {
  let stderr = "";
  vi.spyOn(process.stderr, "write").mockImplementation((chunk: string | Uint8Array) => {
    stderr += String(chunk);
    return true;
  });
  return () => stderr;
}

describe("cowork sessions prune filter flags", () => {
  it.each([
    [["--older-than", "1d", "--max-tokens", "--yes"], "--max-tokens"],
    [["--older-than", "1d", "--yes", "--title"], "--title"],
    [["--older-than", "--dry-run"], "--older-than"],
    [["--limit", "", "--yes"], "--limit"],
  ])("stops before pruning when %j leaves a filter without a value", async (flags, flag) => {
    const stderr = captureStderr();
    expect(await main(["sessions", "prune", ...flags])).toBe(1);
    expect(vi.mocked(spawn)).not.toHaveBeenCalled();
    expect(stderr()).toContain(`Missing value for ${flag}.`);
  });

  it("forwards filters that have values", async () => {
    captureStderr();
    vi.mocked(spawn).mockImplementation(() => {
      const child = new EventEmitter();
      queueMicrotask(() => child.emit("close", 0));
      return child as never;
    });
    expect(
      await main(["sessions", "prune", "--older-than", "1d", "--max-tokens", "0", "--dry-run"]),
    ).toBe(0);
    const argv = vi.mocked(spawn).mock.calls[0][1] as string[];
    const at = argv.indexOf("--max-tokens");
    expect(argv.slice(at, at + 2)).toEqual(["--max-tokens", "0"]);
    expect(argv).toContain("--dry-run");
    expect(argv).not.toContain("--yes");
  });
});
