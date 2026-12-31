import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type NotificationEventName = "click" | "close" | "failed";
type NotificationHandler = () => void;

const mockState = vi.hoisted(() => ({
  isSupported: true,
  shouldThrow: false,
  removed: [] as string[][],
  instances: [] as Array<{
    options: Record<string, unknown>;
    show: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
    handlers: Partial<Record<NotificationEventName, NotificationHandler>>;
    emit: (event: NotificationEventName) => void;
  }>,
}));

vi.mock("electron", () => {
  const mockIcon = { isEmpty: () => false };

  class MockNotification {
    static isSupported = vi.fn(() => mockState.isSupported);
    static remove = vi.fn((ids: string[]) => mockState.removed.push(ids));
    private readonly instance: (typeof mockState.instances)[number];

    constructor(options: Record<string, unknown>) {
      if (mockState.shouldThrow) {
        throw new Error("native notification failed");
      }
      const handlers: Partial<Record<NotificationEventName, NotificationHandler>> = {};
      this.instance = {
        options,
        show: vi.fn(),
        close: vi.fn(),
        handlers,
        emit: (event: NotificationEventName) => handlers[event]?.(),
      };
      mockState.instances.push(this.instance);
    }

    on(event: NotificationEventName, handler: NotificationHandler): this {
      this.instance.handlers[event] = handler;
      return this;
    }

    show(): void {
      this.instance.show();
    }

    close(): void {
      this.instance.close();
    }
  }
  return {
    app: {
      getAppPath: () => "/app",
    },
    nativeImage: {
      createFromPath: vi.fn(() => mockIcon),
    },
    Notification: MockNotification,
  };
});

vi.mock("fs", () => ({
  default: {
    existsSync: vi.fn((filePath: string) => filePath === "/app/build/icon.png"),
  },
}));

async function loadNotificationCenter() {
  const mod = await import("../NativeNotificationCenter");
  return mod.NativeNotificationCenter.getInstance();
}

describe("nativeSoundOptions", () => {
  it("maps the chosen sound to native options per platform", async () => {
    const { nativeSoundOptions } = await import("../NativeNotificationCenter");
    expect(nativeSoundOptions(undefined, "darwin")).toEqual({ silent: false });
    expect(nativeSoundOptions("default", "darwin")).toEqual({ silent: false });
    expect(nativeSoundOptions("none", "darwin")).toEqual({ silent: true });
    expect(nativeSoundOptions("none", "win32")).toEqual({ silent: true });
    expect(nativeSoundOptions("Glass", "darwin")).toEqual({ silent: false, sound: "Glass" });
    // Named sounds are macOS system sounds; elsewhere the system default plays.
    expect(nativeSoundOptions("Glass", "win32")).toEqual({ silent: false });
  });
});

describe("NativeNotificationCenter", () => {
  beforeEach(() => {
    vi.resetModules();
    mockState.isSupported = true;
    mockState.shouldThrow = false;
    mockState.instances = [];
    mockState.removed = [];
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("shows a silent notification when the sound is set to none", async () => {
    const center = await loadNotificationCenter();
    center.show({ id: "quiet", title: "Title", message: "Message", sound: "none" });
    expect(mockState.instances[0]?.options).toMatchObject({ silent: true });
  });

  it("returns false when native notifications are not supported", async () => {
    mockState.isSupported = false;
    const center = await loadNotificationCenter();

    const result = center.show({
      id: "n1",
      title: "Title",
      message: "Message",
      taskId: "task-1",
    });

    expect(result).toBe(false);
    expect(mockState.instances).toHaveLength(0);
  });

  it("shows a native notification and forwards clicks with the task id", async () => {
    const onClick = vi.fn();
    const center = await loadNotificationCenter();
    center.setOnClick(onClick);

    const result = center.show({
      id: "n1",
      title: "Task complete",
      message: "Report finished",
      taskId: "task-1",
    });

    expect(result).toBe(true);
    expect(mockState.instances[0]?.options).toMatchObject({
      title: "Task complete",
      body: "Report finished",
      timeoutType: "default",
    });
    // macOS renders the app icon itself; an explicit icon would be duplicated on the right.
    if (process.platform === "darwin") {
      expect(mockState.instances[0]?.options).not.toHaveProperty("icon");
    } else {
      expect(mockState.instances[0]?.options).toHaveProperty("icon");
    }
    expect(mockState.instances[0]?.show).toHaveBeenCalledOnce();

    mockState.instances[0]?.emit("click");

    expect(onClick).toHaveBeenCalledWith("n1", "task-1");
  });

  it("shows an answer's markdown as plain text", async () => {
    const center = await loadNotificationCenter();
    center.show({
      id: "n1",
      title: "Finished · List **Top-Level** Folders",
      message: "## Top-level folders\n\n**Total: 43 folders** (33 regular and 10 hidden)",
    });
    expect(mockState.instances[0]?.options).toMatchObject({
      title: "Finished · List Top-Level Folders",
      body: "Top-level folders\nTotal: 43 folders (33 regular and 10 hidden)",
    });
  });

  it("returns false when creating the native notification fails", async () => {
    mockState.shouldThrow = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const center = await loadNotificationCenter();

    const result = center.show({
      id: "n1",
      title: "Title",
      message: "Message",
    });

    expect(result).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      "[Notifications] Native notification failed:",
      expect.any(Error),
    );
    warn.mockRestore();
  });

  it("logs an asynchronous delivery failure instead of drawing a banner of its own", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const center = await loadNotificationCenter();

    const result = center.show({
      id: "n1",
      title: "Task complete",
      message: "Report finished",
    });

    expect(result).toBe(true);
    mockState.instances[0]?.emit("failed");
    expect(warn).toHaveBeenCalledWith(
      "[Notifications] The system did not deliver the notification:",
      undefined,
    );
    warn.mockRestore();
  });

  it("withdraws a notification whose banner already left the screen", async () => {
    const center = await loadNotificationCenter();
    center.show({ id: "n1", title: "Input needed", message: "Which one?" });
    center.show({ id: "n2", title: "Finished", message: "Done" });
    mockState.instances[0]?.emit("close");

    center.withdraw(["n1"]);
    expect(mockState.instances[0]?.close).toHaveBeenCalledOnce();
    expect(mockState.instances[1]?.close).not.toHaveBeenCalled();

    center.withdraw(["n1"]);
    expect(mockState.instances[0]?.close).toHaveBeenCalledOnce();
  });

  it("replaces the earlier notification when the same entry is shown again", async () => {
    const center = await loadNotificationCenter();
    center.show({ id: "n1", title: "Input needed", message: "First" });
    center.show({ id: "n1", title: "Input needed", message: "Second" });
    expect(mockState.instances[0]?.close).toHaveBeenCalledOnce();

    center.withdraw(["n1"]);
    expect(mockState.instances[1]?.close).toHaveBeenCalledOnce();
  });

  it("removes a notification that a crashed run left behind, by its id, on macOS only", async () => {
    vi.stubGlobal("process", { ...process, env: process.env, platform: "darwin" });
    let center = await loadNotificationCenter();
    center.show({ id: "n1", title: "Input needed", message: "Which one?" });
    expect(mockState.instances[0]?.options).toMatchObject({ id: "n1" });
    center.withdraw(["left-behind"]);
    expect(mockState.removed).toEqual([["left-behind"]]);

    vi.resetModules();
    vi.stubGlobal("process", { ...process, env: process.env, platform: "win32" });
    center = await loadNotificationCenter();
    // Windows limits this field to 64 characters, and a bot notification's id is longer.
    center.show({ id: "n2", title: "Input needed", message: "Which one?" });
    expect(mockState.instances[1]?.options).not.toHaveProperty("id");
    center.withdraw(["n2"]);
    expect(mockState.instances[1]?.close).toHaveBeenCalledOnce();
    expect(mockState.removed).toHaveLength(1);
  });

  it("stays silent in a hidden test copy unless the check asks for notifications", async () => {
    const center = await loadNotificationCenter();
    vi.stubEnv("COWORK_TEST_HIDE_MAIN_WINDOW", "1");
    expect(center.show({ id: "n1", title: "Title", message: "Message" })).toBe(false);
    expect(mockState.instances).toHaveLength(0);

    vi.stubEnv("COWORK_TEST_NATIVE_NOTIFICATIONS", "1");
    expect(center.show({ id: "n1", title: "Title", message: "Message" })).toBe(true);
    expect(mockState.instances).toHaveLength(1);
  });
});
