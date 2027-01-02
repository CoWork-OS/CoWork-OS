import { afterEach, describe, expect, it, vi } from "vitest";
import { attachTerminalClipboard, terminalClipboardAction } from "../terminal-clipboard";

const WINDOWS = { isMac: false, isWindows: true };
const LINUX = { isMac: false, isWindows: false };
const MAC = { isMac: true, isWindows: false };

const press = (keys: string, code = "") => {
  const parts = keys.split("+");
  return {
    key: parts.at(-1) ?? "",
    code,
    ctrlKey: parts.includes("Ctrl"),
    shiftKey: parts.includes("Shift"),
    altKey: parts.includes("Alt"),
    metaKey: parts.includes("Meta"),
  };
};

describe("clipboard keys in a terminal", () => {
  it.each([
    ["Ctrl+c", true, WINDOWS, "copy"],
    ["Ctrl+c", true, LINUX, "copy"],
    ["Ctrl+c", false, WINDOWS, null],
    ["Ctrl+Shift+C", true, LINUX, "copy"],
    // Without a selection it must not interrupt the program.
    ["Ctrl+Shift+C", false, LINUX, "copy"],
    ["Ctrl+v", false, WINDOWS, "paste"],
    ["Ctrl+v", false, LINUX, null],
    ["Ctrl+Shift+V", false, LINUX, "paste"],
    ["Ctrl+Alt+c", true, WINDOWS, null],
    ["c", true, WINDOWS, null],
    ["Ctrl+c", true, MAC, null],
    ["Ctrl+v", false, MAC, null],
  ] as const)("%s with selection=%s", (keys, selected, platform, action) => {
    expect(terminalClipboardAction(press(keys), selected, platform)).toBe(action);
  });

  it("knows the key on a layout without Latin letters", () => {
    expect(terminalClipboardAction(press("Ctrl+с", "KeyC"), true, WINDOWS)).toBe("copy");
  });
});

describe("a terminal with clipboard keys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("copies the selection once and then lets Ctrl+C interrupt", () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    let selection = "npm run build";
    let handle: (event: KeyboardEvent) => boolean = () => true;
    attachTerminalClipboard(
      {
        attachCustomKeyEventHandler: (handler) => void (handle = handler),
        hasSelection: () => selection !== "",
        getSelection: () => selection,
        clearSelection: () => void (selection = ""),
      },
      WINDOWS,
      vi.fn(),
    );
    const preventDefault = vi.fn();
    const ctrlC = { ...press("Ctrl+c"), type: "keydown", preventDefault } as never;
    expect(handle(ctrlC)).toBe(false);
    expect(writeText).toHaveBeenCalledExactlyOnceWith("npm run build");
    expect(preventDefault).toHaveBeenCalledOnce();
    // Still held down: the repeats must not interrupt.
    expect(handle({ ...(ctrlC as KeyboardEvent), repeat: true })).toBe(false);
    preventDefault.mockClear();
    expect(handle(ctrlC)).toBe(true);
    expect(writeText).toHaveBeenCalledOnce();

    // A paste is the browser's own, so its default must stay.
    const ctrlV = { ...press("Ctrl+v"), type: "keydown", preventDefault } as never;
    expect(handle(ctrlV)).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
