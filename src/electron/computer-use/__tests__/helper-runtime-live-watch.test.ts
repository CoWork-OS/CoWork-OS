import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SOURCE = Buffer.from("// helper source\n");
const STAMP = `${createHash("sha256").update(SOURCE).digest("hex")}\n`;

const mocks = vi.hoisted(() => ({
  stampOnDisk: "",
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
  writeFile: vi.fn(async (path: unknown, data: unknown) => {
    if (String(path).endsWith("bridge.sha256")) mocks.stampOnDisk = String(data);
  }),
  readFile: vi.fn(async (_path: unknown, encoding?: unknown) =>
    encoding === "utf8" ? mocks.stampOnDisk : SOURCE,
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
  mocks.stampOnDisk = STAMP;
  mocks.spawn.mockReset().mockImplementation(() => fakeProcess());
  mocks.spawnSync.mockReset().mockReturnValue({ status: 0, stdout: "", stderr: "" });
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
const hostExclusions = [
  "--exclude-bundle",
  "com.cowork-os.app",
  "--exclude-bundle",
  "com.cowork-os.app.dev",
  "--exclude-bundle",
  "com.github.Electron",
  "--exclude-pid",
  String(process.pid),
];
const compiles = () => mocks.spawnSync.mock.calls.filter(([command]) => command === "xcrun");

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
        ...hostExclusions,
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
    [{ ...watchOptions, windowId: 1.5 }],
    [{ ...watchOptions, windowId: 2 ** 32 }],
    [{ ...watchOptions, maxEdge: 63 }],
    [{ ...watchOptions, maxEdge: 2049 }],
    [{ ...watchOptions, minIntervalMs: 199 }],
    [{ ...watchOptions, minIntervalMs: 10_001 }],
    [{ ...watchOptions, maxEdge: Number.NaN }],
    [{ ...watchOptions, excludePids: [watchOptions.pid] }],
    [{ ...watchOptions, excludePids: [1.5] }],
    [{ ...watchOptions, excludeBundleIds: ["bad/id"] }],
    [
      {
        ...watchOptions,
        excludeBundleIds: Array.from({ length: 14 }, (_, i) => `com.example.a${i}`),
      },
    ],
  ])("refuses invalid options %j without spawning", async (options) => {
    const { runtime } = await freshRuntime();
    await expect(runtime.startLiveWatch(options)).rejects.toThrow(RangeError);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  // Not in the table above: the pid would change that test's name on every run.
  it("refuses to watch CoWork's own process", async () => {
    const { runtime } = await freshRuntime();
    await expect(runtime.startLiveWatch({ ...watchOptions, pid: process.pid })).rejects.toThrow(
      RangeError,
    );
    expect(mocks.spawn).not.toHaveBeenCalled();
  });

  it("adds caller exclusions to CoWork's own", async () => {
    const { runtime } = await freshRuntime();
    await runtime.startLiveWatch({
      ...watchOptions,
      excludeBundleIds: ["com.example.vault", "com.cowork-os.app"],
      excludePids: [555, process.pid],
    });
    const args = mocks.spawn.mock.calls[0][1] as string[];
    expect(args.slice(9)).toEqual([
      ...hostExclusions.slice(0, 6),
      "--exclude-bundle",
      "com.example.vault",
      "--exclude-pid",
      String(process.pid),
      "--exclude-pid",
      "555",
    ]);
  });

  it("is macOS only", async () => {
    const { runtime } = await freshRuntime();
    setPlatform("win32");
    await expect(runtime.startLiveWatch(watchOptions)).rejects.toThrow(/only available on macOS/);
    expect(mocks.spawn).not.toHaveBeenCalled();
  });
});

describe("live watch lifecycle", () => {
  it("stop() ends live watches; restarting the RPC helper does not", async () => {
    const { runtime } = await freshRuntime();
    const watch = (await runtime.startLiveWatch(watchOptions)) as unknown as ReturnType<
      typeof fakeProcess
    >;
    // A read-only AX recovery restarts the RPC helper only.
    mocks.replies.push(
      () => ({ ok: false, error: { code: "ax_inventory_unavailable", message: "AX unavailable" } }),
      () => ({ ok: true, result: [] }),
    );
    await expect(runtime.listWindows(42)).resolves.toEqual([]);
    const rpcHelper = mocks.spawn.mock.results[1].value as ReturnType<typeof fakeProcess>;
    expect(rpcHelper.kill).toHaveBeenCalledWith("SIGTERM");
    expect(watch.kill).not.toHaveBeenCalled();

    runtime.stop();
    expect(watch.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("forgets a watch that exited on its own", async () => {
    const { runtime } = await freshRuntime();
    const watch = (await runtime.startLiveWatch(watchOptions)) as unknown as ReturnType<
      typeof fakeProcess
    >;
    watch.emit("exit", 0, null);
    runtime.stopLiveWatches();
    expect(watch.kill).not.toHaveBeenCalled();
  });

  it("stops running watches before recompiling the helper", async () => {
    const { runtime } = await freshRuntime();
    const first = (await runtime.startLiveWatch(watchOptions)) as unknown as ReturnType<
      typeof fakeProcess
    >;
    expect(compiles()).toHaveLength(0);
    mocks.stampOnDisk = "outdated\n";
    await runtime.startLiveWatch(watchOptions);
    expect(compiles()).toHaveLength(1);
    expect(first.kill).toHaveBeenCalledWith("SIGTERM");
    expect(mocks.spawnSync.mock.invocationCallOrder[0]).toBeGreaterThan(
      first.kill.mock.invocationCallOrder[0],
    );
  });

  it("serializes concurrent starts with one helper install", async () => {
    mocks.stampOnDisk = "outdated\n";
    const { runtime } = await freshRuntime();
    const watches = (await Promise.all([
      runtime.startLiveWatch(watchOptions),
      runtime.startLiveWatch({ ...watchOptions, windowId: 78 }),
    ])) as unknown as Array<ReturnType<typeof fakeProcess>>;
    expect(compiles()).toHaveLength(1);
    expect(mocks.spawnSync.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.spawn.mock.invocationCallOrder[0],
    );
    for (const watch of watches) expect(watch.kill).not.toHaveBeenCalled();
  });
});

describe("helper command payload", () => {
  it("never lets argument keys replace the request id or command", async () => {
    const { runtime } = await freshRuntime();
    await runtime.background({ action: "observe", cmd: "activateApp", id: "spoofed" });
    expect(mocks.requests).toHaveLength(1);
    expect(mocks.requests[0].cmd).toBe("background");
    expect(mocks.requests[0].id).toMatch(/^req_\d+$/);
    expect(mocks.requests[0].action).toBe("observe");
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

  it.each([
    ["stale_snapshot", "user_input_since_observe"],
    ["user_conflict", "held_input"],
    ["stale_snapshot", "window_changed"],
    ["stale_snapshot", "focus_changed"],
  ])("surfaces the pre-dispatch refusal %s / %s", async (code, reason) => {
    const { module, runtime } = await freshRuntime();
    mocks.replies.push(() => ({
      ok: false,
      error: { code, reason, message: "Observe again before acting" },
    }));
    const failure = await runtime.background(request, { liveIdleMs: 800 }).catch((e) => e);
    expect(failure).toBeInstanceOf(module.HelperCommandError);
    expect(failure.code).toBe(code);
    expect(failure.reason).toBe(reason);
  });

  it.each([["User-Input"], ["x".repeat(65)], [42]])(
    "drops a malformed reason %#",
    async (reason) => {
      const { module, runtime } = await freshRuntime();
      mocks.replies.push(() => ({
        ok: false,
        error: { code: "stale_snapshot", reason, message: "Observe again before acting" },
      }));
      const failure = await runtime.background(request, { liveIdleMs: 800 }).catch((e) => e);
      expect(failure).toBeInstanceOf(module.HelperCommandError);
      expect(failure.code).toBe("stale_snapshot");
      expect(failure.reason).toBeUndefined();
    },
  );
});

describe("background takeover option", () => {
  const pointer = { action: "pointer_click", x: 10, y: 20, session: "s" };
  const takeover = {
    grantId: "0123456789abcdef-grant",
    inputTag: 123456789,
    targetPid: 4242,
    refusedBundleIds: ["com.apple.Passwords", "com.jetbrains."],
  };

  it("passes the grant, tag and refused apps only with a pointer action", async () => {
    const { runtime } = await freshRuntime();
    await runtime.background(pointer, { liveIdleMs: 800, takeover });
    expect(mocks.requests[0]).toMatchObject({
      action: "pointer_click",
      liveIdleMs: 800,
      takeoverGrant: takeover.grantId,
      inputTag: takeover.inputTag,
      targetPid: 4242,
      refusedBundleIds: takeover.refusedBundleIds,
    });
    expect(mocks.requests[0]).not.toHaveProperty("passThroughWindowIds");
  });

  it("passes CoWork's own overlay window numbers when there are any", async () => {
    const { runtime } = await freshRuntime();
    await runtime.background(pointer, {
      liveIdleMs: 800,
      takeover: { ...takeover, passThroughWindowIds: [812, 812, 813] },
    });
    expect(mocks.requests[0]).toMatchObject({ passThroughWindowIds: [812, 813] });
  });

  it.each([
    ["a pointer action without a grant", pointer, { liveIdleMs: 800 }],
    ["a grant without liveIdleMs", pointer, { takeover }],
    ["a grant on a background action", { action: "press", pid: 1 }, { liveIdleMs: 800, takeover }],
    ["a bad grant id", pointer, { liveIdleMs: 800, takeover: { ...takeover, grantId: "x" } }],
    ["a bad tag", pointer, { liveIdleMs: 800, takeover: { ...takeover, inputTag: 0 } }],
    ["a bad target", pointer, { liveIdleMs: 800, takeover: { ...takeover, targetPid: 0 } }],
    [
      "a bad refused id",
      pointer,
      { liveIdleMs: 800, takeover: { ...takeover, refusedBundleIds: ["bad id"] } },
    ],
    [
      "a bad overlay window number",
      pointer,
      { liveIdleMs: 800, takeover: { ...takeover, passThroughWindowIds: [0] } },
    ],
    [
      "too many overlay windows",
      pointer,
      {
        liveIdleMs: 800,
        takeover: { ...takeover, passThroughWindowIds: [1, 2, 3, 4, 5, 6, 7, 8, 9] },
      },
    ],
  ])("refuses %s before anything is sent", async (_name, request, options) => {
    const { runtime } = await freshRuntime();
    await expect(runtime.background(request, options)).rejects.toThrow(RangeError);
    expect(mocks.requests).toHaveLength(0);
  });

  it.each(["takeoverGrant", "inputTag", "targetPid", "refusedBundleIds", "passThroughWindowIds"])(
    "never accepts %s inside the request itself",
    async (key) => {
      const { runtime } = await freshRuntime();
      await expect(
        runtime.background({ ...pointer, [key]: 1 }, { liveIdleMs: 800, takeover }),
      ).rejects.toThrow(/explicit background option/);
      expect(mocks.requests).toHaveLength(0);
    },
  );

  it("gives the window watch the session's input tag", async () => {
    const { runtime } = await freshRuntime();
    await runtime.startLiveWatch({ ...watchOptions, inputTag: 42 });
    const args = mocks.spawn.mock.calls[0][1] as string[];
    expect(args.slice(-2)).toEqual(["--input-tag", "42"]);
    await expect(runtime.startLiveWatch({ ...watchOptions, inputTag: 1.5 })).rejects.toThrow(
      RangeError,
    );
  });
});
