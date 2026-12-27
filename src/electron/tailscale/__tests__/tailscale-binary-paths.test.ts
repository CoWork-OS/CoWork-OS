import * as fs from "fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookups = vi.hoisted(() => [] as string[]);
vi.mock("child_process", () => {
  const fail = (command: string, ...rest: unknown[]) => {
    lookups.push(command);
    (rest.at(-1) as (error: Error) => void)(new Error("not installed"));
  };
  return { exec: fail, execFile: fail, spawn: vi.fn() };
});

import { clearTailscaleCache, findTailscaleBinary } from "../tailscale";

describe("where Tailscale is looked for", () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  let tried: Array<{ file: string; mode: number | undefined }>;

  beforeEach(() => {
    tried = [];
    lookups.length = 0;
    clearTailscaleCache();
    vi.spyOn(fs.promises, "access").mockImplementation(async (file, mode) => {
      tried.push({ file: String(file), mode });
      throw new Error("missing");
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(process, "platform", platform);
  });

  it.each([
    ["darwin", "/opt/homebrew/bin/tailscale", "which tailscale", fs.constants.X_OK],
    ["linux", "/usr/bin/tailscale", "which tailscale", fs.constants.X_OK],
    [
      "win32",
      "C:\\Program Files\\Tailscale\\tailscale.exe",
      "where tailscale",
      // Windows has no execute permission to check.
      fs.constants.R_OK,
    ],
  ])("%s", async (name, file, lookup, mode) => {
    Object.defineProperty(process, "platform", { ...platform, value: name });
    expect(await findTailscaleBinary()).toBeNull();
    expect(tried).toContainEqual({ file, mode });
    expect(lookups).toContain(lookup);
  });
});
