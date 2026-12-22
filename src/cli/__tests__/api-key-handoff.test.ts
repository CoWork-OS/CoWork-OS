import { EventEmitter } from "node:events";
import { spawn, type SpawnOptions } from "node:child_process";
import { PassThrough, Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY_STDIN_FLAG, receiveApiKey, sendApiKey } from "../api-key-handoff";
import { main } from "../main";

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: vi.fn(),
}));

const KEY = "fixture-provider-key";
let stdin: PassThrough;

beforeEach(() => {
  vi.stubEnv("OPENAI_API_KEY", "");
  stdin = new PassThrough();
  vi.mocked(spawn).mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdin, kill: vi.fn() });
    setImmediate(() => child.emit("close", 0, null));
    return child as never;
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(spawn).mockReset();
});

/** Everything the CLI passed to the one process it started. */
function spawned() {
  const calls = vi.mocked(spawn).mock.calls as unknown as [string, string[], SpawnOptions][];
  expect(calls).toHaveLength(1);
  const [executable, args, options] = calls[0];
  return { commandLine: [executable, ...args], options };
}

describe("cowork providers configure", () => {
  it.each([
    ["the --api-key flag", ["--api-key", KEY], ""],
    ["the environment variable", [], KEY],
  ])("keeps a key from %s out of the runner's arguments", async (_source, flags, envKey) => {
    vi.stubEnv("OPENAI_API_KEY", envKey);
    const model = ["--model", "gpt-5.5"];
    expect(await main(["providers", "configure", "openai", ...flags, ...model])).toBe(0);

    const { commandLine, options } = spawned();
    expect(commandLine.filter((arg) => arg.includes(KEY))).toEqual([]);
    expect(commandLine).toEqual(
      expect.arrayContaining(["--providers-configure", "openai", "gpt-5.5", API_KEY_STDIN_FLAG]),
    );
    expect(options.stdio).toEqual(["pipe", "inherit", "inherit"]);
    // A typed key is not copied to the environment either.
    if (!envKey) expect(Object.values(options.env ?? {})).not.toContain(KEY);
    await expect(receiveApiKey(stdin)).resolves.toBe(KEY);
  });

  it("does not announce a key when there is none", async () => {
    expect(await main(["providers", "configure", "openai", "--model", "gpt-5.5"])).toBe(0);
    const { commandLine, options } = spawned();
    expect(commandLine).not.toContain(API_KEY_STDIN_FLAG);
    expect(options.stdio).toBe("inherit");
  });
});

describe("API key handoff", () => {
  it("joins a key that arrives in pieces", async () => {
    const bytes = Buffer.from("clé-secrète\n");
    const pieces = Array.from(bytes, (byte) => Buffer.from([byte]));
    await expect(receiveApiKey(Readable.from(pieces))).resolves.toBe("clé-secrète");
  });

  it("reports a missing key instead of saving settings without it", async () => {
    await expect(receiveApiKey(Readable.from([]))).rejects.toThrow("Nothing was saved");
  });

  it("survives a runner that stops before reading", () => {
    sendApiKey({ stdin }, KEY);
    expect(() => stdin.emit("error", new Error("write EPIPE"))).not.toThrow();
  });
});
