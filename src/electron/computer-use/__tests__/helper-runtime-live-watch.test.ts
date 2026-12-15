import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SOURCE = Buffer.from("// helper source\n");
const STAMP = `${createHash("sha256").update(SOURCE).digest("hex")}\n`;

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  spawnSync: vi.fn(),
  replies: [] as Array<(request: Record<string, unknown>) => Record<string, unknown>>,
  requests: [] as Array<Record<string, unknown>>,
}));

vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("child_process")>()),
  spawn: mocks.spawn,
  spawnSync: mocks.spawnSync,
}));
vi.mock("fs", async (original) => ({
  ...(await original<typeof import("fs")>()),
  existsSync: vi.fn(() => true),
}));
vi.mock("fs/promises", async (original) => ({
  ...(await original<typeof import("fs/promises")>()),
  access: vi.fn(async () => undefined),
  mkdir: vi.fn(async () => undefined),
  chmod: vi.fn(async () => undefined),
  writeFile: vi.fn(async () => undefined),
  readFile: vi.fn(async (_path: unknown, encoding?: unknown) =>
    encoding === "utf8" ? STAMP : SOURCE,
  ),
}));

function fakeProcess() {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    killed: false,
    stdout: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    stderr: Object.assign(new EventEmitter(), { setEncoding: vi.fn() }),
    kill: vi.fn(),
    stdin: {
      write: (payload: string, callback?: (error?: Error) => void) => {
        const request = JSON.parse(payload) as Record<string, unknown>;
        mocks.requests.push(request);
        callback?.();
        const reply = mocks.replies.shift()?.(request) ?? { ok: true, result: {} };
        setTimeout(() =>
          child.stdout.emit("data", `${JSON.stringify({ id: request.id, ...reply })}\n`),
        );
        return true;
      },
    },
  });
  return child;
}

const originalPlatform = process.platform;
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
}

beforeEach(() => {
  mocks.spawn.mockReset().mockImplementation(() => fakeProcess());
  mocks.spawnSync.mockReset();
  mocks.replies.length = 0;
  mocks.requests.length = 0;
  setPlatform("darwin");
});

afterEach(() => {
  setPlatform(originalPlatform);
});

async function freshRuntime() {
  const module = await import("../helper-runtime");
  return { module, runtime: new module.ComputerUseHelperRuntime() };
}

const watchOptions = { pid: 4321, windowId: 77, maxEdge: 1280, minIntervalMs: 200 };

describe("startLiveWatch", () => {
  it("spawns a separate watch process of the same helper binary", async () => {
    const { runtime } = await freshRuntime();
    const watch = await runtime.startLiveWatch(watchOptions);

    expect(mocks.spawnSync).not.toHaveBeenCalled(); // installed helper is current
    expect(mocks.spawn).toHaveBeenCalledTimes(1);
    expect(mocks.spawn).toHaveBeenCalledWith(
      runtime.getHelperPath(),
      [
        "--live-watch",
        "--pid",
        "4321",
        "--window",
        "77",
        "--max-edge",
        "1280",
        "--min-interval-ms",
        "200",
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    expect(watch).toBe(mocks.spawn.mock.results[0].value);

    // RPC commands still get their own helper process; the watch never carries them.
    await runtime.listApps();
    expect(mocks.spawn).toHaveBeenCalledTimes(2);
    expect(mocks.spawn.mock.calls[1][1]).toEqual([]);
    expect(mocks.requests).toHaveLength(1);
  });

  it.each([
    [{ ...watchOptions, pid: 0 }],
    [{ ...watchOptions, pid: process.pid }],
    [{ ...watchOptions, windowId: 1.5 }],
    [{ ...watchOptions, windowId: 2 ** 32 }],
    [{ ...watchOptions, maxEdge: 63 }],
    [{ ...watchOptions, maxEdge: 4097 }],
    [{ ...watchOptions, minIntervalMs: 49 }],
    [{ ...watchOptions, minIntervalMs: 10_001 }],
    [{ ...watchOptions, maxEdge: Number.NaN }],
  ])("refuses invalid options %j without spawning", async (options) => {
    const { runtime } = await freshRuntime();
    await expect(runtime.startLiveWatch(options)).rejects.toThrow(RangeError);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("is macOS only", async () => {
    const { runtime } = await freshRuntime();
    setPlatform("win32");
    await expect(runtime.startLiveWatch(watchOptions)).rejects.toThrow(/only available on macOS/);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

describe("background liveIdleMs option", () => {
  const request = { action: "press", pid: 42, windowId: 100, session: "s", token: "t" };

  it("leaves the request shape unchanged when the option is absent", async () => {
    const { runtime } = await freshRuntime();
    await runtime.background(request);
    await runtime.background(request, {});
    expect(mocks.requests).toHaveLength(2);
    for (const sent of mocks.requests) {
      const { id, ...rest } = sent;
      expect(typeof id).toBe("string");
      expect(rest).toEqual({ cmd: "background", ...request });
      expect(Object.prototype.hasOwnProperty.call(sent, "liveIdleMs")).toBe(false);
    }
  });

  it("passes a valid liveIdleMs to the helper", async () => {
    const { runtime } = await freshRuntime();
    await runtime.background(request, { liveIdleMs: 300 });
    await runtime.background(request, { liveIdleMs: 5000 });
    expect(mocks.requests.map((sent) => sent.liveIdleMs)).toEqual([300, 5000]);
  });

  it.each([299, 5001, 800.5, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "rejects liveIdleMs %s before anything is sent",
    async (liveIdleMs) => {
      const { runtime } = await freshRuntime();
      await expect(runtime.background(request, { liveIdleMs })).rejects.toThrow(RangeError);
      expect(mocks.spawn).not.toHaveBeenCalled();
      expect(mocks.requests).toHaveLength(0);
    },
  );

  it("never accepts liveIdleMs inside the request itself", async () => {
    const { runtime } = await freshRuntime();
    await expect(runtime.background({ ...request, liveIdleMs: 800 })).rejects.toThrow(
      /explicit background option/,
    );
    expect(mocks.requests).toHaveLength(0);
  });

  it("surfaces the helper's user_input_overlap reason", async () => {
    const { module, runtime } = await freshRuntime();
    mocks.replies.push(() => ({
      ok: false,
      error: {
        code: "outcome_unknown",
        reason: "user_input_overlap",
        message: "Your input arrived while a live action was being dispatched",
      },
    }));
    const failure = await runtime.background(request, { liveIdleMs: 800 }).catch((e) => e);
    expect(failure).toBeInstanceOf(module.HelperCommandError);
    expect(failure.code).toBe("outcome_unknown");
    expect(failure.reason).toBe("user_input_overlap");
  });
});
