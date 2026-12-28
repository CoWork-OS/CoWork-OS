import { isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildKeyboardShortcuts } from "../CommandMenu/keyboard-shortcuts";
import { readShortcutOverrides } from "../CommandMenu/shortcut-overrides";
import { SHORTCUT_GROUPS, ShortcutSettings, type ShortcutSettingsProps } from "../ShortcutSettings";

// The suite has no DOM. State and refs persist by call order and every effect runs again after
// each render, as a commit would; the page, its rows and the key handling under test are real.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  index: 0,
  effects: [] as Array<() => void | (() => void)>,
  cleanups: [] as Array<() => void>,
  slot(initial: unknown): number {
    const index = hooks.index++;
    if (index >= hooks.slots.length) hooks.slots.push(initial);
    return index;
  },
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = hooks.slot(initial);
    return [hooks.slots[index], (value: unknown) => void (hooks.slots[index] = value)];
  },
  useRef: (initial: unknown) => hooks.slots[hooks.slot({ current: initial })],
  useMemo: (create: () => unknown) => create(),
  useCallback: (callback: unknown) => callback,
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  useEffect: (effect: () => void | (() => void)) => void hooks.effects.push(effect),
}));

type HostElement = ReactElement<Record<string, unknown>>;

/** Every host element under a node, in order, with the page's own components rendered. */
function elements(node: ReactNode): HostElement[] {
  if (Array.isArray(node)) return node.flatMap((child: ReactNode) => elements(child));
  if (!isValidElement<Record<string, unknown>>(node)) return [];
  if (typeof node.type === "function") return elements(renderComponent(node));
  return [node, ...elements(node.props.children as ReactNode)];
}

function renderComponent(node: HostElement): ReactNode {
  return (node.type as (props: unknown) => ReactNode)(node.props);
}

function text(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((child: ReactNode) => text(child)).join("");
  if (!isValidElement<Record<string, unknown>>(node)) return "";
  if (typeof node.type === "function") return text(renderComponent(node));
  return text(node.props.children as ReactNode);
}

type Listener = (event: unknown) => void;
let listeners: Array<{ type: string; listener: Listener; capture: boolean }>;

/** Runs capture listeners first, then the others, until one stops the event. */
function dispatch(event: { type: string; stopped?: boolean }) {
  const found = listeners.filter((entry) => entry.type === event.type);
  for (const entry of [...found].sort((a, b) => Number(b.capture) - Number(a.capture))) {
    if (event.stopped) break;
    entry.listener(event);
  }
}

function press(key: string, code: string, held: Partial<KeyboardEventInit> = {}) {
  const event = {
    type: "keydown",
    key,
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    ...held,
    defaultPrevented: false,
    stopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopImmediatePropagation() {
      event.stopped = true;
    },
  };
  dispatch(event);
  return event;
}

let props: ShortcutSettingsProps;

function page() {
  hooks.index = 0;
  hooks.effects = [];
  const tree = ShortcutSettings(props);
  for (const cleanup of hooks.cleanups.splice(0)) cleanup();
  for (const effect of hooks.effects) {
    const cleanup = effect();
    if (cleanup) hooks.cleanups.push(cleanup);
  }
  const all = elements(tree);
  const button = (name: string) =>
    all.find(
      (element) =>
        element.type === "button" && (element.props["aria-label"] ?? text(element)) === name,
    );
  return {
    all,
    button,
    click(name: string) {
      const target = { focus: vi.fn(), nextElementSibling: { focus: vi.fn() } };
      const onClick = button(name)?.props.onClick as ((event: unknown) => void) | undefined;
      if (!onClick) throw new Error(`No button named ${name}`);
      onClick({ currentTarget: target });
      return target;
    },
    /** The row of an action as read: its name, place, buttons and keys. */
    row: (title: string) =>
      text(all.find((element) => element.type === "li" && text(element).startsWith(title))),
    titles: () =>
      all
        .filter((element) => element.type === "li")
        .map((element) => text(elements(element.props.children as ReactNode)[1])),
    role: (role: string) => all.filter((element) => element.props.role === role).map(text),
    search(value: string) {
      const field = all.find((element) => element.type === "input");
      (field!.props.onChange as (event: unknown) => void)({ target: { value } });
    },
  };
}

const MENU = "Open the command menu";
const CHANGE_MENU = `Change shortcut for ${MENU}`;
const RESET_MENU = `Reset shortcut for ${MENU}`;
const J = ["j", "KeyJ", { metaKey: true }] as const;

let appHandler: ReturnType<typeof vi.fn<Listener>>;

beforeEach(() => {
  hooks.slots = [];
  hooks.cleanups = [];
  listeners = [];
  props = {};
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("window", {
    addEventListener: (type: string, listener: Listener, capture = false) =>
      listeners.push({ type, listener, capture }),
    removeEventListener: (type: string, listener: Listener, capture = false) => {
      listeners = listeners.filter(
        (entry) => entry.type !== type || entry.listener !== listener || entry.capture !== capture,
      );
    },
    dispatchEvent: dispatch,
  });
  appHandler = vi.fn<Listener>();
  // Registered before the page, as the app's own handlers are.
  window.addEventListener("keydown", appHandler);
});

afterEach(() => vi.unstubAllGlobals());

describe("changing a shortcut", () => {
  it("records the next keys without running what they do", () => {
    const target = page().click(CHANGE_MENU);
    expect(target.focus).toHaveBeenCalled();
    expect(page().row(MENU)).toContain("Press the new keys");

    expect(press("Meta", "MetaLeft", { metaKey: true }).defaultPrevented).toBe(true);
    expect(page().row(MENU)).toContain("Press the new keys");
    expect(press(...J).defaultPrevented).toBe(true);
    expect(appHandler).not.toHaveBeenCalled();

    const after = page();
    expect(after.row(MENU)).toBe(`${MENU}ResetChange⌘J`);
    expect(after.role("status")).toEqual(["Changed to ⌘J."]);
    expect(readShortcutOverrides()["command-menu"]).toMatchObject({ code: "KeyJ", metaKey: true });

    press(...J);
    expect(appHandler).toHaveBeenCalledTimes(1);
  });

  it("cancels on Escape and leaves the keys alone", () => {
    page().click(CHANGE_MENU);
    page();
    expect(press("Escape", "Escape").defaultPrevented).toBe(true);
    expect(appHandler).not.toHaveBeenCalled();
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);
    expect(readShortcutOverrides()).toEqual({});
  });

  it("says who has the keys and waits for others", () => {
    page().click(CHANGE_MENU);
    page();
    press("f", "KeyF", { metaKey: true });
    const refused = page();
    expect(refused.role("alert")).toEqual(["⌘F is already used for “Find in session” (Session)."]);
    expect(refused.row(MENU)).toContain("Press the new keys");
    expect(appHandler).not.toHaveBeenCalled();

    press(...J);
    const after = page();
    expect(after.role("alert")).toEqual([]);
    expect(after.row(MENU)).toBe(`${MENU}ResetChange⌘J`);
  });

  it("stops when the button or the window loses the focus, and when the page closes", () => {
    page().click(CHANGE_MENU);
    (page().button(CHANGE_MENU)!.props.onBlur as () => void)();
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);

    page().click(CHANGE_MENU);
    page();
    dispatch({ type: "blur" });
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);

    page().click(CHANGE_MENU);
    page();
    for (const cleanup of hooks.cleanups.splice(0)) cleanup();
    expect(press(...J).defaultPrevented).toBe(false);
    expect(appHandler).toHaveBeenCalledTimes(1);
  });

  it("lets Tab leave the button", () => {
    page().click(CHANGE_MENU);
    page();
    expect(press("Tab", "Tab").defaultPrevented).toBe(false);
  });

  it("treats the default keys as no change", () => {
    page().click(CHANGE_MENU);
    page();
    press("k", "KeyK", { metaKey: true });
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);
    expect(readShortcutOverrides()).toEqual({});
  });
});

describe("resetting", () => {
  const record = (name: string, ...keys: Parameters<typeof press>) => {
    page().click(`Change shortcut for ${name}`);
    page();
    press(...keys);
  };

  it("offers Reset only for a changed shortcut, and keeps the keyboard focus in the row", () => {
    expect(page().button(RESET_MENU)).toBeUndefined();
    expect(page().button("Reset all")).toBeUndefined();
    record(MENU, ...J);
    const target = page().click(RESET_MENU);
    expect(target.nextElementSibling.focus).toHaveBeenCalled();
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);
    expect(page().button("Reset all")).toBeUndefined();
  });

  it("does not take back keys another shortcut has now", () => {
    record(MENU, ...J);
    record("Show keyboard shortcuts", "k", "KeyK", { metaKey: true });
    page().click(RESET_MENU);
    expect(page().role("alert")).toEqual(["⌘K is already used for “Show keyboard shortcuts”."]);
    expect(page().row(MENU)).toContain("⌘J");

    page().click("Reset all");
    expect(readShortcutOverrides()).toEqual({});
    expect(page().row(MENU)).toBe(`${MENU}Change⌘K`);
    expect(page().row("Show keyboard shortcuts")).toBe("Show keyboard shortcutsChange⌘/");
  });
});

describe("the list", () => {
  it("has one group for every place a shortcut works", () => {
    const grouped = SHORTCUT_GROUPS.flatMap((group) => group.places);
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const isMac of [true, false]) {
      for (const { where } of buildKeyboardShortcuts(isMac)) expect(grouped).toContain(where);
    }
    expect(page().titles()).toHaveLength(buildKeyboardShortcuts(true).length);
  });

  it("shows fixed shortcuts with their keys only", () => {
    expect(page().row("Open Settings")).toBe("Open Settings⌘,");
    expect(page().row("Step one frame")).toBe("Step one frameVideo player,.");
  });

  it("filters by action and by keys, typed as words too", () => {
    const find = (query: string) => {
      page().search(query);
      return page().titles();
    };
    expect(find("command menu")).toContain(MENU);
    expect(find("command menu")).not.toContain("Open Settings");
    expect(find("⌘⇧D")).toEqual(["Show changes beside the conversation"]);
    expect(find("cmd+shift+d")).toEqual(["Show changes beside the conversation"]);
    expect(find("zzzz")).toEqual([]);
    expect(text(page().all[0])).toContain("No shortcuts match “zzzz”.");
  });

  it("puts the switches of the global shortcuts in their section, in place of the rows", () => {
    props = { globalShortcuts: <b>Switches</b> };
    const section = () => page().all.find((element) => element.type === "section");
    const wrapper = () =>
      page().all.find((element) => element.type === "div" && text(element) === "Switches");
    expect(text(section())).toContain("From any app");
    expect(page().titles()).toContain("Quick task window");
    expect(page().titles()).not.toContain("Attach the window in front to your message");
    expect(wrapper()?.props.hidden).toBe(false);

    page().search("dictate");
    expect(section()?.props.hidden).toBe(false);
    expect(wrapper()?.props.hidden).toBe(false);

    page().search("command menu");
    expect(section()?.props.hidden).toBe(true);
  });
});
