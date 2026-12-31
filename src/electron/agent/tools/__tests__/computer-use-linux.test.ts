import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LinuxBackgroundRefusedError,
  LinuxDesktopProvider,
} from "../../../computer-use/linux/provider";
import { HelperCommandError } from "../../../computer-use/helper-runtime";
import type { LinuxAppIdentity } from "../../../computer-use/linux/app-identity";
import { setComputerUseProviderFactoryForTesting } from "../../../computer-use/provider";
import { ComputerUseSessionManager } from "../../../computer-use/session-manager";
import { BuiltinToolsSettingsManager } from "../builtin-settings";
import { ComputerUseTools } from "../computer-use-tools";

vi.mock("../../../computer-use/shortcut-guard", () => ({
  ShortcutGuard: class {
    enable = vi.fn();
    disable = vi.fn();
    withoutEscape = vi.fn(async (run: () => Promise<unknown>) => await run());
  },
}));

const MOUSEPAD: LinuxAppIdentity = {
  name: "Mousepad",
  bundleId: "usr.bin.mousepad",
  consentKey: "app:usr.bin.mousepad",
};
const XTERM: LinuxAppIdentity = {
  name: "XTerm",
  consentKey: "app:usr.bin.xterm",
  sensitive: "commands",
};

const originalPlatform = process.platform;
const setPlatform = (value: string) =>
  Object.defineProperty(process, "platform", { configurable: true, value });

function setMode(nativeComputerUseMode: "background" | "ask_visible" | "visible"): void {
  vi.spyOn(BuiltinToolsSettingsManager, "getComputerUseAutomationSettings").mockReturnValue({
    browserAutomationMode: "background",
    nativeComputerUseMode,
  });
}

/** The real provider class, with a desktop of two apps behind it. */
function makeDesktop(session: "x11" | "wayland" = "x11") {
  const client = { isRunning: () => true, start: vi.fn(), call: vi.fn(), stop: vi.fn() };
  const env = session === "x11" ? { DISPLAY: ":0" } : { WAYLAND_DISPLAY: "wayland-0" };
  const provider = new LinuxDesktopProvider(client as Any, {} as Any, env) as Any;
  const apps: Record<number, LinuxAppIdentity> = { 42: MOUSEPAD, 43: XTERM };
  let minimized = false;
  let picture = 0;
  Object.assign(provider, {
    ensureReadyWithInteractivePermissions: vi.fn().mockResolvedValue(undefined),
    identify: vi.fn(async (pid: number) => apps[pid]),
    listApps: vi.fn(async () =>
      Object.entries(apps).map(([pid, app]) => ({
        appName: app.name,
        ...(app.bundleId ? { bundleId: app.bundleId } : {}),
        pid: Number(pid),
        isFrontmost: pid === "42",
      })),
    ),
    getFrontmost: vi.fn(async () => ({ appName: "Mousepad", pid: 42, windowId: 100 })),
    listWindows: vi.fn(async (pid: number) => [
      {
        windowId: pid === 42 ? 100 : 101,
        title: "Window",
        framePoints: { x: 0, y: 0, w: 300, h: 200 },
        scaleFactor: 1,
        isMinimized: minimized,
        isOnscreen: !minimized,
        isMain: true,
        isFocused: true,
      },
    ]),
    screenshot: vi.fn(async () => ({
      pngBase64: Buffer.from(`png ${picture}`).toString("base64"),
      width: 300,
      height: 200,
      scaleFactor: 1,
    })),
    click: vi.fn(async () => {
      picture += 1;
      return "sent";
    }),
    type: vi.fn(async () => "confirmed"),
    press: vi.fn(async () => "sent"),
    bringToFront: vi.fn(async () => {
      minimized = false;
    }),
  });
  setComputerUseProviderFactoryForTesting(() => provider);
  return { provider, apps, minimize: () => (minimized = true) };
}

let nextTask = 0;
function makeTools(
  answer: (type: string, options: Any) => boolean | Promise<boolean> = () => true,
) {
  let rules = "rules-1";
  const daemon = {
    logEvent: vi.fn(),
    getTaskConsentAuthority: vi.fn(async (_task: string, details: Any) =>
      JSON.stringify([rules, details.appId, details.level]),
    ),
    requestApproval: vi.fn(async (_task, type, _text, _details, options) => answer(type, options)),
  };
  const taskId = `linux-${(nextTask += 1)}`;
  const tools = new ComputerUseTools(
    { id: "w", name: "W", path: "/tmp", createdAt: 0, permissions: {} } as Any,
    daemon as Any,
    taskId,
  );
  const cards = () =>
    daemon.requestApproval.mock.calls.map(([, , , , options]) => options.appAccess);
  return { tools, daemon, taskId, cards, changeRules: () => (rules = "rules-2") };
}

beforeEach(() => {
  setPlatform("linux");
  setMode("background");
});

afterEach(() => {
  setPlatform(originalPlatform);
  setComputerUseProviderFactoryForTesting(null);
  ComputerUseSessionManager.resetForTesting();
  ComputerUseTools.resetForTesting();
  vi.restoreAllMocks();
});

describe("computer use on Linux: asking about apps", () => {
  it("asks once per app and task, before the first picture", async () => {
    const { provider } = makeDesktop();
    const { tools, cards } = makeTools(() => {
      expect(provider.screenshot).not.toHaveBeenCalled();
      return true;
    });
    await tools.screenshot();
    await tools.click(10, 10);
    await tools.typeText("hello");
    expect(cards()).toEqual([
      { name: "Mousepad", bundleId: "usr.bin.mousepad", level: "background" },
    ]);
  });

  it("shows a warning and offers no lasting answer for a terminal", async () => {
    makeDesktop();
    const { tools, daemon, cards } = makeTools();
    await tools.screenshot({ app: "XTerm" });
    expect(cards()).toEqual([{ name: "XTerm", sensitive: "commands", level: "background" }]);
    expect(daemon.requestApproval.mock.calls[0][3]).not.toHaveProperty("bundleId");
  });

  it("takes no picture and does nothing after a no", async () => {
    const { provider } = makeDesktop();
    const { tools } = makeTools(() => false);
    await expect(tools.screenshot()).rejects.toThrow(/didn't allow computer use in Mousepad/);
    expect(provider.screenshot).not.toHaveBeenCalled();
    await expect(tools.click(10, 10)).rejects.toThrow();
    expect(provider.click).not.toHaveBeenCalled();
  });

  it("asks again when the rules for the task changed", async () => {
    makeDesktop();
    const { tools, cards, changeRules } = makeTools();
    await tools.screenshot();
    changeRules();
    await tools.screenshot();
    expect(cards()).toHaveLength(2);
  });

  it("asks again after the person stopped the session, not after it simply ended", async () => {
    makeDesktop();
    const { tools, cards, taskId } = makeTools();
    await tools.screenshot();
    ComputerUseSessionManager.getInstance().endSessionIfOwner(taskId);
    await vi.waitFor(() =>
      expect(ComputerUseSessionManager.getInstance().getActiveTaskId()).toBeNull(),
    );
    await tools.screenshot();
    expect(cards()).toHaveLength(1);
    await ComputerUseSessionManager.getInstance().abortSession(taskId);
    await tools.screenshot();
    expect(cards()).toHaveLength(2);
  });

  it("does nothing when a stop comes while it waits for the answer", async () => {
    const { provider } = makeDesktop();
    let reply!: (value: boolean) => void;
    const { tools, taskId } = makeTools(() => new Promise((resolve) => (reply = resolve)));
    const picture = tools.screenshot();
    await vi.waitFor(() => expect(reply).toBeDefined());
    await ComputerUseSessionManager.getInstance().abortSession(taskId);
    reply(true);
    await expect(picture).rejects.toThrow(/stopped/);
    expect(provider.screenshot).not.toHaveBeenCalled();
  });

  it("doesn't carry the answer over to another program in the same window", async () => {
    const { provider, apps } = makeDesktop();
    const { tools } = makeTools(() => {
      apps[42] = XTERM;
      return true;
    });
    await expect(tools.screenshot()).rejects.toThrow(/window changed while waiting/);
    expect(provider.screenshot).not.toHaveBeenCalled();
  });

  it("lists the open apps when none matches", async () => {
    makeDesktop();
    const { tools } = makeTools();
    await expect(tools.screenshot({ app: "Gimp" })).rejects.toThrow(/Open apps: Mousepad, XTerm\./);
  });
});

describe("computer use on Linux: actions", () => {
  const refuse = () =>
    vi.fn(async (...args: unknown[]) => {
      if (args.at(-1) === "background") throw new LinuxBackgroundRefusedError("no route");
      return "sent";
    });

  it("never calls an unconfirmed action done", async () => {
    const { provider } = makeDesktop();
    const { tools } = makeTools();
    await tools.screenshot();
    expect((await tools.click(10, 10)).note).toMatch(/didn't confirm its effect/);
    provider.click = vi.fn(async () => "sent");
    expect((await tools.click(10, 10)).note).toMatch(/may have had no effect/);
    provider.click = vi.fn(async () => "confirmed");
    expect((await tools.click(10, 10)).note).toBeUndefined();
    // What the picture itself needs to say is kept beside that.
    const { screenshot } = provider;
    provider.screenshot = vi.fn(async () => ({ ...(await screenshot()), note: "Partly covered." }));
    provider.click = vi.fn(async () => "sent");
    expect((await tools.click(10, 10)).note).toMatch(/may have had no effect.*Partly covered\.$/);
  });

  it("stays in the background when that is the person's setting", async () => {
    const { provider } = makeDesktop();
    provider.press = refuse();
    const { tools, cards } = makeTools();
    await tools.screenshot();
    await expect(tools.pressKeys(["ctrl", "s"])).rejects.toThrow(
      /Nothing was done.*Native desktop control/,
    );
    expect(provider.press).toHaveBeenCalledTimes(1);
    expect(provider.bringToFront).not.toHaveBeenCalled();
    expect(cards()).toHaveLength(1);
  });

  it("asks a second time before it uses the person's keyboard", async () => {
    setMode("ask_visible");
    const { provider } = makeDesktop();
    provider.press = refuse();
    let allow = false;
    const { tools, cards } = makeTools((_type, options) =>
      options.appAccess.level === "visible" ? allow : true,
    );
    await tools.screenshot({ app: "XTerm" });
    await expect(tools.pressKeys(["enter"])).rejects.toThrow();
    expect(provider.press).toHaveBeenCalledTimes(1);
    allow = true;
    await tools.pressKeys(["enter"]);
    expect(provider.bringToFront).toHaveBeenCalledTimes(1);
    expect(provider.press.mock.calls.at(-1).at(-1)).toBe("foreground");
    expect(cards().at(-1)).toMatchObject({ level: "visible", sensitive: "commands" });
  });

  it("asks once for both when visible control is the setting", async () => {
    setMode("visible");
    const { provider } = makeDesktop();
    provider.press = refuse();
    const { tools, cards } = makeTools();
    await tools.screenshot();
    await tools.pressKeys(["ctrl", "s"]);
    expect(cards()).toEqual([expect.objectContaining({ level: "visible" })]);
  });

  it("opens a minimized window only with visible control", async () => {
    const { provider, minimize } = makeDesktop();
    minimize();
    const { tools } = makeTools();
    await expect(tools.screenshot()).rejects.toThrow(/minimized/);
    expect(provider.bringToFront).not.toHaveBeenCalled();
    setMode("ask_visible");
    await tools.screenshot();
    expect(provider.bringToFront).toHaveBeenCalledTimes(1);
  });

  it("asks to check the place of text that went into a filled field", async () => {
    const { provider } = makeDesktop();
    provider.type = vi.fn(async () => "inserted" as const);
    const { tools } = makeTools();
    await tools.screenshot();
    expect((await tools.typeText("Lovelace")).note).toMatch(/can be before the old text/);
  });

  it("says that a field was chosen, not clicked", async () => {
    const { provider } = makeDesktop();
    provider.click = vi.fn(async () => {
      throw new LinuxBackgroundRefusedError("a text field", true);
    });
    const { tools } = makeTools();
    await tools.screenshot();
    expect((await tools.click(10, 10)).note).toMatch(/was not clicked/);
  });

  it("refuses combinations that reach the desktop before asking anything", async () => {
    const { provider } = makeDesktop();
    const { tools } = makeTools();
    await tools.screenshot();
    for (const keys of [["super", "l"], ["alt", "f4"], ["ctrl+alt+delete"]]) {
      await expect(tools.pressKeys(keys)).rejects.toThrow(/Blocked key combination/);
    }
    expect(provider.press).not.toHaveBeenCalled();
  });

  it("offers no keyboard on Wayland, whatever the setting", async () => {
    setMode("visible");
    const { provider } = makeDesktop("wayland");
    provider.press = refuse();
    const { tools, cards } = makeTools();
    await tools.screenshot();
    await expect(tools.pressKeys(["enter"])).rejects.toThrow(/Nothing was done.*Wayland/);
    expect(provider.bringToFront).not.toHaveBeenCalled();
    expect(cards()).toEqual([expect.objectContaining({ level: "background" })]);
  });

  it("asks nothing more when an action closed the window, and doesn't say it wasn't done", async () => {
    setMode("ask_visible");
    const { provider } = makeDesktop();
    const { tools, cards } = makeTools();
    await tools.screenshot();
    provider.screenshot = vi.fn(async () => {
      throw new HelperCommandError("The desktop refused this and did nothing.", "window_not_found");
    });
    await expect(tools.click(10, 10)).rejects.toThrow(/took this action.*Don't repeat/);
    expect(provider.screenshot).toHaveBeenCalledTimes(1);
    expect(cards()).toHaveLength(1);
  });

  it("stops between two steps when the person stops the session", async () => {
    setMode("visible");
    const { provider } = makeDesktop();
    const { tools, taskId } = makeTools();
    provider.press = vi.fn(async (_target, _combo, delivery: string) => {
      if (delivery === "background") throw new LinuxBackgroundRefusedError("no route");
      return "sent";
    });
    provider.bringToFront = vi.fn(async () => {
      await ComputerUseSessionManager.getInstance().abortSession(taskId);
    });
    await tools.screenshot();
    await expect(tools.pressKeys(["enter"])).rejects.toThrow(/stopped/);
    expect(provider.press).toHaveBeenCalledTimes(1);
  });
});
