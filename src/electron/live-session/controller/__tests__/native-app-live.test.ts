import { afterEach, describe, expect, it, vi } from "vitest";
import { buildAssistantApprovalRequest } from "../../../agent/assistant-approval";
import { NativeAppTools } from "../../../agent/tools/native-app-tools";
import { LiveSessionCapability, LiveTaskRegistry } from "../live-task-registry";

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

function fixture(taskId = "live-task", capability?: LiveSessionCapability) {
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
  let waitSeen: number | undefined;
  const daemon = {
    getTaskConsentAuthority: vi.fn(async () => "authority-1"),
    timelineRowsCommitted: vi.fn(async () => {}),
    getTaskEvents: () => events,
    requestApproval: vi.fn(async (..._args: unknown[]) => {
      waitSeen = capability?.approvalWaitSince();
      return true;
    }),
    logEvent: vi.fn((_taskId: string, type: string, payload: Record<string, unknown>) =>
      events.push({ type, payload }),
    ),
  };
  const tools = new NativeAppTools({} as never, daemon as never, taskId, runtime as never);
  if (capability) tools.attachLiveSession(capability);
  return { runtime, daemon, tools, waitSeen: () => waitSeen };
}

function register(taskId = "live-task"): LiveSessionCapability {
  return LiveTaskRegistry.register({
    taskId,
    bundleId: "com.example.target",
    pid: 42,
    windowId: 100,
    liveIdleMs: 900,
  });
}

describe("native_app in a live session", () => {
  it("passes liveIdleMs only to the controller's own instance, for the exact pid and window", async () => {
    const capability = register();
    const f = fixture("live-task", capability);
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

  it("reads back after a live action without a screenshot; every other readback keeps it", async () => {
    const capability = register();
    const live = fixture("live-task", capability);
    live.runtime.background.mockImplementation(async (...args: unknown[]) => {
      const request = args[0] as Record<string, unknown>;
      return request.action === "observe" && request.screenshot === true
        ? { dispatch: "acknowledged", capture: { pngBase64: "iVBORw0KGgo=", width: 1, height: 1 } }
        : { dispatch: "acknowledged" };
    });
    const result = (await live.tools.run(press())) as Record<string, unknown>;
    expect(live.runtime.background.mock.calls[1]?.[0]).toMatchObject({
      action: "observe",
      screenshot: false,
    });
    expect(result.imageBase64).toBeUndefined();

    // The same task's other window, and a task without the capability, keep the screenshot.
    live.runtime.background.mockClear();
    await live.tools.run(press(42, 101));
    expect(live.runtime.background.mock.calls[1]?.[0]).toMatchObject({ screenshot: true });
    const regular = fixture("regular-task");
    await regular.tools.run(press());
    expect(regular.runtime.background.mock.calls[1]?.[0]).toMatchObject({ screenshot: true });
  });

  it("gives a registry the daemon builds for the same task no allowance and no live consent", async () => {
    register();
    const daemonBuilt = fixture("live-task");
    await daemonBuilt.tools.run(press());
    expect(daemonBuilt.runtime.background.mock.calls[0]).toHaveLength(1);
    const [, , description, details] = daemonBuilt.daemon.requestApproval.mock.calls[0] ?? [];
    expect(description).toBe("Control com.example.target in the background for this task");
    expect(details).toMatchObject({ backgroundOnly: true });
  });

  it("gives another session's capability nothing", async () => {
    register();
    const other = register("other-task");
    const f = fixture("live-task", other);
    await f.tools.run(press());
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

  it("asks a live task's consent in plain words and marks its own approval wait", async () => {
    const capability = register();
    const f = fixture("live-task", capability);
    await f.tools.run(press());
    const [, type, description, details] = f.daemon.requestApproval.mock.calls[0] ?? [];
    expect(type).toBe("computer_use");
    expect(description).toMatch(/Target \(com\.example\.target\) during this live session/);
    expect(description).toMatch(
      /CoWork may act in this app while it is in front, only when your keyboard and mouse have been still, and pauses when you use it\.$/,
    );
    // The card's question reads as sentences: "...use it. Scope: ...".
    const question = buildAssistantApprovalRequest("computer_use", String(description), {
      ...(details as Record<string, unknown>),
      permissionPrompt: { scopePreview: "Target" },
    }).questions[0]?.question;
    expect(question).toMatch(/pauses when you use it\. Scope: Target\./);
    expect(details).toMatchObject({ backgroundOnly: false, liveSession: true });
    expect(String((details as Record<string, unknown>).taskConsentScope)).not.toMatch(
      /no foreground/,
    );
    // The pill may mirror this approval while it waits, and no longer after.
    expect(f.waitSeen()).toEqual(expect.any(Number));
    expect(capability.approvalWaitSince()).toBeUndefined();
  });

  it("keeps the background-only consent for another app in a live task", async () => {
    const capability = register();
    const f = fixture("live-task", capability);
    await f.tools.run(press(43, 100));
    const [, , description, details] = f.daemon.requestApproval.mock.calls[0] ?? [];
    expect(description).toBe("Control com.example.other in the background for this task");
    expect(details).toMatchObject({ backgroundOnly: true });
    expect(f.waitSeen()).toBeUndefined();
  });

  it("stops passing the allowance once the task is unregistered", async () => {
    const capability = register();
    const f = fixture("live-task", capability);
    LiveTaskRegistry.unregister("live-task");
    await f.tools.run(press());
    expect(f.runtime.background.mock.calls[0]).toHaveLength(1);
  });
});

describe("LiveTaskRegistry", () => {
  it("binds one task to one window and one capability, and validates the binding", () => {
    const capability = register();
    expect(() => register()).toThrow(/already/);
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 100, capability)).toBe(900);
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 100, undefined)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", 42, 101, capability)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("live-task", "42", 100, capability)).toBeUndefined();
    expect(LiveTaskRegistry.liveIdleMsFor("other", 42, 100, capability)).toBeUndefined();
    expect(() => new LiveSessionCapability(Symbol("live-session-capability"))).toThrow();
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

  it("tracks overlapping approval waits", () => {
    const capability = register();
    const endFirst = capability.beginApprovalWait(10);
    const endSecond = capability.beginApprovalWait(20);
    expect(capability.approvalWaitSince()).toBe(10);
    endFirst();
    endFirst();
    expect(capability.approvalWaitSince()).toBe(10);
    endSecond();
    expect(capability.approvalWaitSince()).toBeUndefined();
  });
});
