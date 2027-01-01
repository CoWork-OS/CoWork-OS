import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComputerUseSessionManager } from "../../session-manager";
import type { DriverResult } from "../driver-client";
import { LinuxDriverFileError } from "../driver-binary";
import type { AppTextField } from "../password-fields";
import { LinuxBackgroundRefusedError, LinuxDesktopProvider } from "../provider";

type Any = any; // oxlint-disable-line typescript-eslint/no-explicit-any

const PNG = { data: "iVBORw0KGgo=", mimeType: "image/png" };
const ok = (data: Any = {}, image?: DriverResult["image"]): DriverResult => ({
  isError: false,
  data,
  text: "",
  ...(image ? { image } : {}),
});
const refusal = (code: string, reason: string): DriverResult => ({
  isError: true,
  data: {
    code,
    refusal: { code, message: `${code}: ${reason}. Retry with delivery_mode foreground.` },
  },
  text: "",
});
const HEALTHY = {
  checks: [
    { name: "screen_capture_capability", status: "pass" },
    { name: "ax_capability", status: "pass" },
  ],
};
const WINDOW = { pid: 42, windowId: 7 };
const SIZE = { width: 400, height: 300 };
const element = (token: string, role: string, frame: number[], more: Any = {}) => ({
  element_token: token,
  role,
  screenshot_frame: { x: frame[0], y: frame[1], w: frame[2], h: frame[3] },
  ...more,
});

function setup(
  answers: Record<string, Any> = {},
  env: NodeJS.ProcessEnv = { DISPLAY: ":0" },
  driver: () => Promise<string> = async () => "/driver",
  textFields: () => Promise<AppTextField[][] | null> = async () => [],
) {
  let running = false;
  const replies: Record<string, Any> = {
    health_report: ok(HEALTHY),
    active_context: ok({ frontmost_window_id: 7 }),
    list_windows: ok({
      windows: [
        { window_id: 1, pid: process.pid, app_name: "cowork-os", title: "Chat", z_index: 9 },
        { window_id: 7, pid: 42, app_name: "mousepad", title: "note", z_index: 5 },
        {
          window_id: 8,
          pid: 43,
          app_name: "xterm",
          title: "term",
          z_index: 2,
          is_on_screen: false,
        },
        { window_id: 9, pid: null, title: "no owner", z_index: 8 },
      ],
    }),
    get_window_state: ok({ screenshot_width: 400, screenshot_height: 300, elements: [] }, PNG),
    ...answers,
  };
  const call = vi.fn(async (tool: string, args: Any) => {
    const reply = replies[tool];
    if (!reply) return ok({ effect: "unverifiable" });
    return typeof reply === "function" ? reply(args) : reply;
  });
  const client = {
    isRunning: () => running,
    start: vi.fn(async () => {
      running = true;
    }),
    call,
    stop: vi.fn(() => {
      running = false;
    }),
  };
  const apps = {
    identify: vi.fn(async (pid: number, windowClass: string) => ({
      name: windowClass,
      consentKey: String(pid),
      ...(pid === 42 ? { bundleId: "usr.bin.mousepad" } : {}),
    })),
  };
  const provider = new LinuxDesktopProvider(client, apps as Any, env, driver, textFields);
  const sent = (tool: string) =>
    call.mock.calls.filter(([name]) => name === tool).map(([, args]) => args);
  return { provider, client, call, sent };
}

const WAYLAND = { DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland" };
const LEFT = { button: "left" as const, count: 1, size: SIZE };

beforeEach(() => ComputerUseSessionManager.resetForTesting());
afterEach(() => ComputerUseSessionManager.resetForTesting());

describe("Linux desktop state", () => {
  it("checks the desktop and stops the driver again when no task uses it", async () => {
    const { provider, client } = setup();
    await expect(provider.getStatus()).resolves.toMatchObject({
      accessibility: true,
      linux: { kind: "ready", session: "x11" },
    });
    expect(client.stop).toHaveBeenCalled();
  });

  it("answers two questions at once with one check", async () => {
    const { provider, client, sent } = setup();
    const both = await Promise.all([provider.getDesktopState(), provider.getDesktopState()]);
    expect(both.map(({ kind }) => kind)).toEqual(["ready", "ready"]);
    expect(sent("health_report")).toHaveLength(1);
    expect(client.stop).toHaveBeenCalledTimes(1);
  });

  it("checks again for the next task when a stop cut off the running check", async () => {
    let cutOff = (_error: Error) => {};
    const answers = [() => new Promise((_resolve, reject) => (cutOff = reject)), () => ok(HEALTHY)];
    const { provider, client, call } = setup({ health_report: () => answers.shift()!() });
    const first = provider.getDesktopState();
    await vi.waitFor(() => expect(call).toHaveBeenCalledWith("health_report", {}));
    provider.stop();
    const next = provider.getDesktopState();
    cutOff(new Error("Computer use was stopped."));
    await expect(first).resolves.toMatchObject({ kind: "unavailable" });
    await expect(next).resolves.toMatchObject({ kind: "ready" });
    // The stop itself and the end of the second check, not the end of the first.
    expect(client.stop).toHaveBeenCalledTimes(2);
  });

  it("starts no driver for a check that was stopped before it", async () => {
    let found = (_path: string) => {};
    const { provider, client } = setup(
      {},
      { DISPLAY: ":0" },
      () => new Promise((resolve) => (found = resolve)),
    );
    const checking = provider.getDesktopState();
    provider.stop();
    found("/driver");
    await checking;
    expect(client.start).not.toHaveBeenCalled();
  });

  it("starts nothing without a desktop", async () => {
    const { provider, client } = setup({}, {});
    await expect(provider.ensureReadyWithInteractivePermissions()).rejects.toThrow(
      /without a desktop/,
    );
    expect(client.start).not.toHaveBeenCalled();
  });

  it("names a missing driver and checks again the next time", async () => {
    let installed = false;
    const { provider } = setup({}, undefined, async () => {
      if (!installed) throw new LinuxDriverFileError("missing");
      return "/driver";
    });
    await expect(provider.ensureReadyWithInteractivePermissions()).rejects.toThrow(
      /missing from this installation.*Install CoWork OS again/,
    );
    installed = true;
    await expect(provider.ensureReadyWithInteractivePermissions()).resolves.toBeUndefined();
  });
});

describe("Linux windows", () => {
  it("says when other windows cover part of the picture", async () => {
    const at = (window_id: number, x: number, z_index: number, is_on_screen = true) => ({
      window_id,
      pid: 42,
      app_name: "a",
      z_index,
      is_on_screen,
      bounds: { x, y: 0, width: 100, height: 100 },
    });
    const note = async (windows: Any[], env?: NodeJS.ProcessEnv) =>
      (await setup({ list_windows: ok({ windows }) }, env).provider.screenshot(7)).note;
    expect(await note([at(7, 0, 1), at(8, 50, 2)])).toMatch(/cover part of this one/);
    expect(await note([at(7, 0, 2), at(8, 50, 1)])).toBeUndefined();
    expect(await note([at(7, 0, 1), at(8, 100, 2)])).toBeUndefined();
    expect(await note([at(7, 0, 1), at(8, 50, 2, false)])).toBeUndefined();
    expect(await note([at(7, 0, 1), at(8, 50, 2)], WAYLAND)).toBeUndefined();
  });

  it("lists apps once, without windows nobody owns", async () => {
    const { provider } = setup();
    const apps = await provider.listApps();
    expect(apps.map(({ appName, isFrontmost }) => [appName, isFrontmost])).toEqual([
      ["cowork-os", false],
      ["mousepad", true],
      ["xterm", false],
    ]);
    await expect(provider.listWindows(43)).resolves.toMatchObject([{ isMinimized: true }]);
  });

  it("takes the app behind CoWork OS when CoWork OS is in front", async () => {
    const { provider } = setup({ active_context: ok({ frontmost_window_id: 1 }) });
    await expect(provider.getFrontmost()).resolves.toMatchObject({ pid: 42, windowId: 7 });
  });

  it("asks for an app when the desktop doesn't tell what is in front", async () => {
    const { provider } = setup({
      active_context: ok({}),
      list_windows: ok({ windows: [{ window_id: 7, pid: 42, app_name: "a", z_index: null }] }),
    });
    await expect(provider.getFrontmost()).rejects.toThrow(/app or windowTitle/);
  });

  it("does nothing behind a locked screen", async () => {
    const { provider, sent } = setup({ active_context: ok({ screen_locked: true }) });
    await expect(provider.getFrontmost()).rejects.toThrow(/locked/);
    await expect(provider.click(WINDOW, { x: 5, y: 5 }, LEFT, "background")).rejects.toThrow(
      /locked/,
    );
    expect(sent("click")).toEqual([]);
  });

  it("returns the picture in the window's own pixels, or says why there is none", async () => {
    const { provider, sent } = setup();
    await provider.listApps();
    await expect(provider.screenshot(7)).resolves.toEqual({
      pngBase64: PNG.data,
      ...SIZE,
      scaleFactor: 1,
    });
    expect(sent("get_window_state")[0]).toMatchObject({ max_image_dimension: 0 });
    const hidden = setup({
      get_window_state: ok({ screenshot_error: { message: "window is minimized" } }),
    });
    await expect(hidden.provider.screenshot(7)).rejects.toThrow(/minimized/);
  });
});

describe("Linux actions on X11", () => {
  it("passes on whether the desktop confirmed the action", async () => {
    for (const [effect, expected] of [
      ["confirmed", "confirmed"],
      ["unverifiable", "sent"],
      [undefined, "sent"],
    ]) {
      const { provider } = setup({ click: ok({ effect }) });
      await expect(provider.click(WINDOW, { x: 5, y: 6 }, LEFT, "background")).resolves.toBe(
        expected,
      );
    }
    const { provider } = setup({ click: ok({ effect: "suspected_noop" }) });
    await expect(provider.click(WINDOW, { x: 5, y: 6 }, LEFT, "background")).rejects.toThrow(
      /no effect/,
    );
  });

  it("takes no picture between looking at a window and acting in it", async () => {
    const { provider, call } = setup();
    await Promise.all([
      provider.click(WINDOW, { x: 5, y: 5 }, LEFT, "background"),
      provider.screenshot(7),
    ]);
    const steps = call.mock.calls.map(([tool]) => tool);
    expect(steps.filter((tool) => ["get_window_state", "click"].includes(tool))).toEqual([
      "get_window_state",
      "click",
      "get_window_state",
    ]);
  });

  it("drops what was waiting when computer use stops", async () => {
    const { provider, sent } = setup();
    const first = provider.click(WINDOW, { x: 5, y: 5 }, LEFT, "background");
    const waiting = provider.press(WINDOW, { key: "enter", modifiers: [] }, "background");
    const dropped = expect(waiting).rejects.toThrow(/stopped/);
    await Promise.resolve();
    provider.stop();
    await first.catch(() => undefined);
    await dropped;
    expect(sent("press_key")).toEqual([]);
  });

  it("tells a background refusal from other refusals, in its own words", async () => {
    const background = setup({ press_key: refusal("background_unavailable", "no route") });
    const error = await background.provider
      .press(WINDOW, { key: "a", modifiers: [] }, "background")
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(LinuxBackgroundRefusedError);
    expect(error.message).toContain("no route");
    expect(error.message).not.toContain("delivery_mode");
    const other = setup({ press_key: refusal("window_gone", "it closed") });
    await expect(
      other.provider.press(WINDOW, { key: "a", modifiers: [] }, "background"),
    ).rejects.toThrow(/did nothing: it closed/);
  });

  it("does nothing when the window changed size since the picture", async () => {
    const { provider, sent } = setup();
    const size = { width: 500, height: 300 };
    await expect(
      provider.click(WINDOW, { x: 5, y: 5 }, { ...LEFT, size }, "background"),
    ).rejects.toThrow(/changed size/);
    await expect(provider.move(WINDOW, { x: 5, y: 5 }, size, "background")).rejects.toThrow(
      /changed size/,
    );
    expect([...sent("click"), ...sent("hover")]).toEqual([]);
  });

  it("scrolls both ways and drags through every point", async () => {
    const { provider, sent } = setup();
    await provider.scroll(WINDOW, { x: 5, y: 6, scrollX: -2, scrollY: 90 }, SIZE, "foreground");
    expect(sent("scroll")).toMatchObject([
      { direction: "down", amount: 50, delivery_mode: "foreground" },
      { direction: "down", amount: 40 },
      { direction: "left", amount: 2 },
    ]);
    for (const [scrollX, scrollY] of [
      [0, 0],
      [0, 501],
    ]) {
      await expect(
        provider.scroll(WINDOW, { x: 5, y: 6, scrollX, scrollY }, SIZE, "foreground"),
      ).rejects.toThrow(/Nothing was scrolled/);
    }
    expect(sent("scroll")).toHaveLength(3);
    const path = [
      { x: 1, y: 2 },
      { x: 3, y: 4 },
      { x: 5, y: 6 },
    ];
    await provider.drag(WINDOW, path, SIZE, "foreground");
    expect(sent("drag")[0].path).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
    ]);
  });
});

describe("typing on Linux", () => {
  const form = (more: Any[] = []) =>
    ok(
      {
        screenshot_width: 400,
        screenshot_height: 300,
        elements: [
          element("name", "entry", [10, 10, 200, 30], { actions: ["activate"], focused: true }),
          element("city", "entry", [10, 50, 200, 30], { actions: ["activate"] }),
          element("send", "push button", [10, 90, 80, 30], { actions: ["click"] }),
          ...more,
        ],
      },
      PNG,
    );

  it("says when text went into a field that already held some", async () => {
    for (const [value, effect] of [
      ["Ada", "inserted"],
      ["", "confirmed"],
    ]) {
      const state = form();
      (state.data.elements as Any[])[0].value = value;
      const { provider } = setup({
        get_window_state: state,
        type_text: ok({ effect: "confirmed" }),
      });
      await expect(provider.type(WINDOW, "Lovelace", "background")).resolves.toBe(effect);
    }
  });

  it("chooses a field without pressing Enter in it, and types there", async () => {
    const { provider, sent } = setup({ get_window_state: form() });
    await expect(
      provider.click(WINDOW, { x: 20, y: 60 }, LEFT, "background"),
    ).rejects.toMatchObject({ fieldChosen: true });
    expect(sent("click")).toEqual([]);
    await provider.type(WINDOW, "Ankara", "background");
    expect(sent("type_text")[0]).toMatchObject({ element_token: "city", text: "Ankara" });
  });

  it("clicks the chosen field first when it uses the keyboard, and types in pieces", async () => {
    const { provider, sent } = setup({ get_window_state: form() });
    await provider.click(WINDOW, { x: 20, y: 60 }, LEFT, "background").catch(() => undefined);
    await provider.type(WINDOW, "ä".repeat(100), "foreground");
    expect(sent("click")).toMatchObject([{ x: 20, y: 60, delivery_mode: "foreground" }]);
    expect(sent("type_text").map(({ text }) => text.length)).toEqual([40, 40, 20]);
  });

  it("says how much was typed when a later piece is refused", async () => {
    let calls = 0;
    const { provider } = setup({
      get_window_state: form(),
      type_text: () =>
        (calls += 1) === 3 ? refusal("window_gone", "it closed") : ok({ effect: "confirmed" }),
    });
    await expect(provider.type(WINDOW, "a".repeat(100), "foreground")).rejects.toMatchObject({
      code: "partly_done",
      message: expect.stringContaining("the first 80 of 100 characters were typed"),
    });
  });

  it("forgets the field after a click elsewhere, and types into the focused one", async () => {
    const { provider, sent } = setup({ get_window_state: form() });
    await provider.click(WINDOW, { x: 20, y: 60 }, LEFT, "background").catch(() => undefined);
    await provider.click(WINDOW, { x: 20, y: 100 }, LEFT, "background");
    await provider.type(WINDOW, "Ada", "background");
    expect(sent("type_text")[0]).toMatchObject({ element_token: "name" });
  });

  /** The form with the focus on one field, or on none. */
  const focusOn = (token: string, more: Any[] = []) => {
    const state = form(more);
    for (const entry of state.data.elements as Any[]) entry.focused = entry.element_token === token;
    return state;
  };
  const CITY = { x: 20, y: 60 };
  const TAB = { key: "tab", modifiers: [] };
  const SECRET = element("secret", "password text", [10, 130, 200, 30]);

  it.each(["background", "foreground"] as const)(
    "types into the field that a key moved the focus to in the %s",
    async (delivery) => {
      let state = focusOn("name");
      const { provider, sent } = setup({
        get_window_state: () => state,
        press_key: () => ((state = focusOn("city")), ok()),
      });
      await provider.click(WINDOW, { x: 20, y: 20 }, LEFT, delivery).catch(() => undefined);
      await provider.type(WINDOW, "Ada", delivery);
      await provider.press(WINDOW, TAB, delivery);
      await provider.type(WINDOW, "Ankara", delivery);
      const clicks = sent("click").length;
      expect(clicks).toBe(delivery === "background" ? 0 : 1);
      if (delivery === "background")
        expect(sent("type_text").map((args) => args.element_token)).toEqual(["name", "city"]);
    },
  );

  it("forgets the field after text that ends with a tab", async () => {
    let state = focusOn("name");
    const { provider, sent } = setup({
      get_window_state: () => state,
      type_text: () => ((state = focusOn("city")), ok()),
    });
    await provider.click(WINDOW, { x: 20, y: 20 }, LEFT, "foreground");
    await provider.type(WINDOW, "Ada\t", "foreground");
    await provider.type(WINDOW, "Ankara", "foreground");
    expect(sent("click")).toHaveLength(1);
  });

  it("clicks a field that was only chosen before keys go to it", async () => {
    const { provider, sent } = setup({ get_window_state: focusOn("name") });
    await provider.click(WINDOW, CITY, LEFT, "background").catch(() => undefined);
    await expect(provider.press(WINDOW, TAB, "background")).rejects.toBeInstanceOf(
      LinuxBackgroundRefusedError,
    );
    expect(sent("press_key")).toEqual([]);
    await provider.press(WINDOW, TAB, "foreground");
    expect(sent("click")).toMatchObject([{ ...CITY, delivery_mode: "foreground" }]);
    expect(sent("press_key")).toHaveLength(1);
  });

  it("keeps the field when the app refuses the key", async () => {
    const { provider, sent } = setup({
      get_window_state: focusOn("city"),
      press_key: refusal("background_unavailable", "no route"),
    });
    await provider.click(WINDOW, CITY, LEFT, "background").catch(() => undefined);
    await expect(provider.press(WINDOW, TAB, "background")).rejects.toThrow(/no route/);
    await provider.type(WINDOW, "Ankara", "background");
    expect(sent("type_text")[0]).toMatchObject({ element_token: "city" });
  });

  it("doesn't type by the old position after a scroll or a drag", async () => {
    for (const move of ["scroll", "drag"] as const) {
      const { provider, sent } = setup({ get_window_state: focusOn("name") });
      const run = () =>
        move === "scroll"
          ? provider.scroll(WINDOW, { x: 5, y: 6, scrollX: 0, scrollY: 3 }, SIZE, "background")
          : provider.drag(WINDOW, [CITY, { x: 1, y: 1 }], SIZE, "background");
      await provider.click(WINDOW, CITY, LEFT, "background").catch(() => undefined);
      await run();
      await expect(provider.type(WINDOW, "Ankara", "background")).rejects.toThrow(/has moved/);
      expect(sent("type_text")).toEqual([]);
      // A field that was really clicked is found by its focus instead.
      await provider.click(WINDOW, CITY, LEFT, "foreground");
      await run();
      await provider.type(WINDOW, "Ada", "background");
      expect(sent("type_text")).toMatchObject([{ element_token: "name" }]);
    }
  });

  it("types nothing when another field took the place of the chosen one", async () => {
    let state = form();
    const { provider, sent } = setup({ get_window_state: () => state });
    await provider.click(WINDOW, CITY, LEFT, "background").catch(() => undefined);
    state = ok(
      {
        screenshot_width: 400,
        screenshot_height: 300,
        elements: [element("phone", "entry", [10, 40, 200, 30])],
      },
      PNG,
    );
    await expect(provider.type(WINDOW, "Ankara", "background")).rejects.toThrow(/has moved/);
    expect(sent("type_text")).toEqual([]);
  });

  it.each(["background", "foreground"] as const)(
    "enters nothing in a password field by single keys in the %s",
    async (delivery) => {
      const key = (name: string, ...modifiers: string[]) => ({ key: name, modifiers });
      for (const focus of ["secret", "none"]) {
        const { provider, sent } = setup({ get_window_state: focusOn(focus, [{ ...SECRET }]) });
        for (const combo of [
          key("s"),
          key("s", "shift"),
          key("space"),
          key("v", "ctrl"),
          key("insert", "shift"),
        ]) {
          await expect(provider.press(WINDOW, combo, delivery)).rejects.toThrow(/password field/);
        }
        expect(sent("press_key")).toEqual([]);
        await provider.press(WINDOW, key("enter"), delivery);
        await provider.press(WINDOW, key("a", "ctrl"), delivery);
        expect(sent("press_key")).toHaveLength(2);
      }
      const other = setup({ get_window_state: focusOn("name", [{ ...SECRET }]) });
      await other.provider.press(WINDOW, key("s"), delivery);
      expect(other.sent("press_key")).toHaveLength(1);
    },
  );

  it("lets no tab or line break carry text on to a password field", async () => {
    const { provider, sent } = setup({ get_window_state: focusOn("name", [{ ...SECRET }]) });
    for (const text of ["ada\tsecret", "ada\nsecret"]) {
      await expect(provider.type(WINDOW, text, "foreground")).rejects.toThrow(
        /one field at a time/,
      );
    }
    expect(sent("type_text")).toEqual([]);
    // Without keys the text can't leave the field it is written into.
    await provider.type(WINDOW, "one\ttwo", "background");
    await provider.type(WINDOW, "ada\t", "foreground");
    expect(sent("type_text")).toMatchObject([
      { text: "one\ttwo", element_token: "name" },
      { text: "ada\t" },
    ]);
  });

  it.each(["background", "foreground"] as const)(
    "stops in the %s when a line break brings up a password field",
    async (delivery) => {
      let state = ok({ screenshot_width: 400, screenshot_height: 300, elements: [] }, PNG);
      const { provider, sent } = setup({
        get_window_state: () => state,
        type_text: () => ((state = form([{ ...SECRET }])), ok()),
      });
      await expect(provider.type(WINDOW, "ada\nsecret", delivery)).rejects.toMatchObject({
        code: "partly_done",
        message: expect.stringContaining("the first 4 of 10 characters were typed"),
      });
      expect(sent("type_text").map(({ text }) => text)).toEqual(["ada\n"]);
    },
  );

  it("types all lines, and counts them together when a later piece is refused", async () => {
    const lines = `one\n${"b".repeat(60)}`;
    const { provider, sent } = setup();
    await provider.type(WINDOW, lines, "foreground");
    expect(
      sent("type_text")
        .map(({ text }) => text)
        .join(""),
    ).toBe(lines);
    let calls = 0;
    const refused = setup({
      type_text: () => ((calls += 1) === 2 ? refusal("window_gone", "it closed") : ok()),
    });
    await expect(refused.provider.type(WINDOW, lines, "foreground")).rejects.toMatchObject({
      code: "partly_done",
      message: expect.stringContaining("the first 4 of 64 characters were typed"),
    });
  });

  it("types nothing when the chosen field is gone", async () => {
    let state = form();
    const { provider, sent } = setup({ get_window_state: () => state });
    await provider.click(WINDOW, { x: 20, y: 60 }, LEFT, "background").catch(() => undefined);
    state = ok({ screenshot_width: 400, screenshot_height: 300, elements: [] }, PNG);
    await expect(provider.type(WINDOW, "Ada", "background")).rejects.toThrow(/no longer there/);
    expect(sent("type_text")).toEqual([]);
  });

  it.each(["background", "foreground"] as const)(
    "never types into a password field in the %s",
    async (delivery) => {
      const { provider, sent } = setup({
        get_window_state: ok(
          {
            screenshot_width: 400,
            screenshot_height: 300,
            elements: [element("secret", "password text", [10, 10, 200, 30], { focused: true })],
          },
          PNG,
        ),
      });
      await expect(provider.type(WINDOW, "hunter2", delivery)).rejects.toThrow(/password/);
      expect(sent("type_text")).toEqual([]);
    },
  );

  it.each(["background", "foreground"] as const)(
    "types nothing in the %s when a password field may have the focus",
    async (delivery) => {
      const { provider, sent } = setup({
        get_window_state: ok(
          {
            screenshot_width: 400,
            screenshot_height: 300,
            elements: [
              element("name", "entry", [10, 10, 200, 30]),
              element("secret", "password text", [10, 50, 200, 30]),
            ],
          },
          PNG,
        ),
      });
      await expect(provider.type(WINDOW, "hunter2", delivery)).rejects.toThrow(/password field/);
      expect(sent("type_text")).toEqual([]);
    },
  );

  describe("in an app that gives a password field the name of any text field", () => {
    const box = (token: string, y: number, more: Any = {}) =>
      element(token, "text box", [10, y, 200, 30], { frame: { x: 0, y, w: 200, h: 30 }, ...more });
    const boxes = (focused: string) => ({
      get_window_state: ok(
        {
          screenshot_width: 400,
          screenshot_height: 300,
          elements: ["name", "secret"].map((token, at) =>
            box(token, 10 + 40 * at, { focused: token === focused }),
          ),
        },
        PNG,
      ),
    });
    const field = (password: boolean) => ({ role: "text box", password, width: 200, height: 30 });
    const login = async () => [[field(false), field(true)]];
    const X11 = { DISPLAY: ":0" };

    it.each(["background", "foreground"] as const)(
      "types into the name and never into the password in the %s",
      async (delivery) => {
        const name = setup(boxes("name"), X11, undefined, login);
        await name.provider.type(WINDOW, "Ada", delivery);
        expect(name.sent("type_text")).toHaveLength(1);
        const secret = setup(boxes("secret"), X11, undefined, login);
        await expect(secret.provider.type(WINDOW, "hunter2", delivery)).rejects.toThrow(
          /doesn't type into password fields/,
        );
        const letter = { key: "h", modifiers: [] };
        await expect(secret.provider.press(WINDOW, letter, delivery)).rejects.toThrow(/password/);
        expect(secret.sent("type_text")).toEqual([]);
        expect(secret.sent("press_key")).toEqual([]);
      },
    );

    it.each([{ label: "Password" }, { label: "Wi-Fi", value: "••••" }, { description: "Şifre" }])(
      "types nothing into a field that gives itself away by %o",
      async (more) => {
        const elements = [box("secret", 10, { focused: true, ...more })];
        const { provider, sent } = setup({
          get_window_state: ok({ screenshot_width: 400, screenshot_height: 300, elements }, PNG),
        });
        await expect(provider.type(WINDOW, "hunter2", "background")).rejects.toThrow(
          /doesn't type into password fields/,
        );
        expect(sent("type_text")).toEqual([]);
      },
    );

    it("types nothing when the app doesn't say which field is which", async () => {
      const { provider, sent } = setup(boxes("name"), X11, undefined, async () => null);
      await expect(provider.type(WINDOW, "Ada", "background")).rejects.toThrow(/may be a password/);
      expect(sent("type_text")).toEqual([]);
    });

    it("types nothing after a stop while the app was asked", async () => {
      let say = (_fields: never[]) => {};
      const { provider, sent } = setup(
        boxes("name"),
        X11,
        undefined,
        () => new Promise((resolve) => (say = resolve)),
      );
      const typing = provider.type(WINDOW, "Ada", "background");
      await vi.waitFor(() => expect(sent("get_window_state")).toHaveLength(1));
      await Promise.resolve();
      provider.stop();
      say([]);
      await expect(typing).rejects.toThrow(/stopped/);
      expect(sent("type_text")).toEqual([]);
    });
  });
});

describe("Linux actions on Wayland", () => {
  /** Two buttons above each other; the desktop says only where they are in the window. */
  const buttons = (origin: { x: number; y: number }, shift = 0) =>
    ok(
      {
        screenshot_width: 400,
        screenshot_height: 300,
        window_bounds: { ...origin, width: 400, height: 300 },
        elements: [
          ["menu", 0, 0, 40, 26],
          ["first", 40, 0, 40, 26],
          ["second", 2, 26, 390, 26],
          ["third", 2, 52, 390, 26],
        ].map(([token, x, y, w, h]) => ({
          element_token: token,
          role: "push button",
          actions: ["click"],
          // The driver's one exception: the control in the corner gets the window's own place.
          frame:
            token === "menu"
              ? { ...origin, w, h }
              : { x: (x as number) + shift, y: (y as number) + shift, w, h },
        })),
      },
      PNG,
    );

  it("presses the control under the point by name, not by position", async () => {
    for (const origin of [
      { x: 0, y: 25 },
      { x: 640, y: 25 },
    ]) {
      const { provider, sent } = setup({ get_window_state: buttons(origin) }, WAYLAND);
      await provider.click(WINDOW, { x: 5, y: 40 }, LEFT, "background");
      await provider.click(WINDOW, { x: 5, y: 5 }, LEFT, "background");
      expect(sent("click").map((args) => args.element_token)).toEqual(["second", "menu"]);
      expect(sent("click")[0]).not.toHaveProperty("x");
    }
  });

  it("presses nothing when positions count from the edge of a window shadow", async () => {
    // The point would be on a neighbour of the control the agent sees there.
    const { provider, sent } = setup(
      { get_window_state: buttons({ x: 300, y: 200 }, 26) },
      WAYLAND,
    );
    await expect(provider.click(WINDOW, { x: 60, y: 60 }, LEFT, "background")).rejects.toThrow(
      /Nothing was done\. In this Wayland session/,
    );
    expect(sent("click")).toEqual([]);
  });

  it("refuses what needs the keyboard or pointer instead of pretending", async () => {
    const { provider, sent } = setup({ get_window_state: buttons({ x: 0, y: 0 }) }, WAYLAND);
    const wayland = /Nothing was done\. In this Wayland session/;
    await expect(
      provider.click(WINDOW, { x: 5, y: 40 }, { ...LEFT, button: "right" }, "background"),
    ).rejects.toThrow(wayland);
    await expect(provider.press(WINDOW, { key: "a", modifiers: [] }, "foreground")).rejects.toThrow(
      wayland,
    );
    await expect(provider.type(WINDOW, "a", "foreground")).rejects.toThrow(wayland);
    expect([...sent("click"), ...sent("press_key"), ...sent("type_text")]).toEqual([]);
  });
});
