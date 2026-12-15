import { afterEach, describe, expect, it, vi } from "vitest";
import { NativeAppTools } from "../../../agent/tools/native-app-tools";
import { LiveTaskRegistry } from "../live-task-registry";

vi.mock("../../../applications/native-desktop-session", () => ({
  requireNativeDesktopSession: vi.fn(async () => {}),
}));
vi.mock("../../../computer-use/session-manager", () => ({
  ComputerUseSessionManager: {
    getInstance: () => ({
      acquire: vi.fn(),
      acquireOrWait: vi.fn(async () => undefined),
      checkNotAborted: vi.fn(),
    }),
  },
}));

const platform = process.platform;
const snapshotId = "12345678-1234-4123-8123-123456789abc";
const token = "12345678-1234-4123-8123-123456789abd";
const press = (pid = 42, windowId = 100) => ({
  action: "press",
  pid,
  windowId,
  snapshotId,
  token,
});

afterEach(() => {
  Object.defineProperty(process, "platform", { configurable: true, value: platform });
  LiveTaskRegistry.clearForTesting();
  vi.restoreAllMocks();
});

function fixture(taskId = "live-task") {
  Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
  const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const runtime = {
    ensureReadyWithInteractivePermissions: vi.fn(async () => {}),
    background: vi.fn(async (..._args: unknown[]) => ({ dispatch: "acknowledged" })),
    listApps: vi.fn(async () => [
      { pid: 42, bundleId: "com.example.target", appName: "Target" },
      { pid: 43, bundleId: "com.example.other", appName: "Other" },
    ]),
    listWindows: vi.fn(async () => []),
  };
  const daemon = {
    getTaskConsentAuthority: vi.fn(async () => "authority-1"),
    timelineRowsCommitted: vi.fn(async () => {}),
    getTaskEvents: () => events,
    requestApproval: vi.fn(async (..._args: unknown[]) => true),
    logEvent: vi.fn((_taskId: string, type: string, payload: Record<string, unknown>) =>
      events.push({ type, payload }),
    ),
  };
  const tools = new NativeAppTools({} as never, daemon as never, taskId, runtime as never);
  return { runtime, daemon, tools };
}

function register(taskId = "live-task") {
  LiveTaskRegistry.register({
    taskId,
    bundleId: "com.example.target",
    pid: 42,
    windowId: 100,
    liveIdleMs: 900,
  });
}

describe("native_app in a live session", () => {
  it("passes liveIdleMs only for the registered task's exact pid and window", async () => {
    register();
    const f = fixture();
    await f.tools.run(press());
    // The action gets the allowance as a typed option, never in the request itself.
    expect(f.runtime.background.mock.calls[0]?.[1]).toEqual({ liveIdleMs: 900 });
    expect(f.runtime.background.mock.calls[0]?.[0]).not.toHaveProperty("liveIdleMs");
    // The readback observe gets none.
    expect(f.runtime.background.mock.calls[1]).toHaveLength(1);

    f.runtime.background.mockClear();
    await f.tools.run(press(42, 101)); // another window of the same app
    expect(f.runtime.background.mock.calls[0]).toHaveLength(1);

    f.runtime.background.mockClear();
    await f.tools.run(press(43, 100)); // another app
    expect(f.runtime.background.mock.calls[0]).toHaveLength(1);
  });

  it("gives regular tasks no allowance and keeps their background-only consent", async () => {
    register();
    const f = fixture("regular-task");
    await f.tools.run(press());
    expect(f.runtime.background.mock.calls[0]).toHaveLength(1);
    const [, , description, details] = f.daemon.requestApproval.mock.calls[0] ?? [];
    expect(description).toBe("Control com.example.target in the background for this task");
    expect(details).toMatchObject({
      backgroundOnly: true,
      taskConsentScope: expect.stringMatching(/no foreground/),
    });
    expect(details).not.toHaveProperty("liveSession");
  });

  it("asks a live task's consent in plain words about acting while the app is in front", async () => {
    register();
    const f = fixture();
    await f.tools.run(press());
    const [, type, description, details] = f.daemon.requestApproval.mock.calls[0] ?? [];
    expect(type).toBe("computer_use");
    expect(description).toMatch(/Target \(com\.example\.target\) during this live session/);
    expect(description).toMatch(
      /CoWork may act in this app while it is in front, only when your keyboard and mouse have been still, and pauses when you use it/,
    );
    expect(details).toMatchObject({ backgroundOnly: false, liveSession: true });
    expect(String((details as Record<string, unknown>).taskConsentScope)).not.toMatch(
      /no foreground/,
    );
  });

  it("keeps the background-only consent for another app in a live task", async () => {
    register();
    const f = fixture();
    await f.tools.run(press(43, 100));
    const [, , description, details] = f.daemon.requestApproval.mock.calls[0] ?? [];
    expect(description).toBe("Control com.example.other in the background for this task");
    expect(details).toMatchObject({ backgroundOnly: true });
  });

  it("stops passing the allowance once the task is unregistered", async () => {
    register();
    const f = fixture();
    LiveTaskRegistry.unregister("live-task");
    await f.tools.run(press());
    expect(f.runtime.background.mock.calls[0]).toHaveLength(1);
  });
});

describe("LiveTaskRegistry", () => {
  it("binds one task to one window and validates the binding", () => {
    register();
    expect(() => register()).toThrow(/already/);
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 100)).toBe(900);
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 101)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", "42", 100)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("other", 42, 100)).toBeUndefined();
    LiveTaskRegistry.rebind({
      taskId: "live-task",
      bundleId: "com.example.other",
      pid: 43,
      windowId: 7,
      liveIdleMs: 900,
    });
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 100)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 43, 7)).toBe(900);
    expect(() =>
      LiveTaskRegistry.rebind({
        taskId: "nope",
        bundleId: "b",
        pid: 1,
        windowId: 1,
        liveIdleMs: 900,
      }),
    ).toThrow();
    expect(() =>
      LiveTaskRegistry.register({
        taskId: "t",
        bundleId: "b",
        pid: 1,
        windowId: 1,
        liveIdleMs: 50,
      }),
    ).toThrow(RangeError);
    expect(() =>
      LiveTaskRegistry.register({
        taskId: "t",
        bundleId: "b",
        pid: 0,
        windowId: 1,
        liveIdleMs: 900,
      }),
    ).toThrow(RangeError);
  });
});
