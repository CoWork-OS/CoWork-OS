import { describe, expect, it } from "vitest";
import { blockedLinuxCombo, parseLinuxKeys } from "../key-combos";

describe("parseLinuxKeys", () => {
  it.each([
    [["ctrl", "s"], { key: "s", modifiers: ["ctrl"] }],
    [["ctrl+shift+s"], { key: "s", modifiers: ["ctrl", "shift"] }],
    [["Return"], { key: "enter", modifiers: [] }],
    [["PageDown"], { key: "page_down", modifiers: [] }],
    [["A"], { key: "a", modifiers: ["shift"] }],
    [["ctrl++"], { key: "+", modifiers: ["ctrl"] }],
    [[" "], { key: "space", modifiers: [] }],
    [["control", "option", "F5"], { key: "f5", modifiers: ["alt", "ctrl"] }],
  ])("reads %j", (keys, combo) => {
    expect(parseLinuxKeys(keys)).toEqual(combo);
  });

  it("refuses what is not one key with modifiers", () => {
    expect(() => parseLinuxKeys(["a", "b"])).toThrow(/one key at a time/);
    expect(() => parseLinuxKeys(["ctrl"])).toThrow(/No key to press/);
    expect(() => parseLinuxKeys(["constructor"])).toThrow(/Unknown key/);
  });
});

describe("blockedLinuxCombo", () => {
  it.each([
    [["super", "l"]],
    [["cmd", "c"]],
    [["alt", "F4"]],
    [["alt", "shift", "tab"]],
    [["ctrl", "alt", "Delete"]],
    [["ctrl", "alt", "F3"]],
    [["ctrl", "alt", "t"]],
    [["ctrl", "q"]],
    // Desktops use these to switch, sign out, turn off, find apps and show other desktops.
    [["alt", "`"]],
    [["alt", "shift", "~"]],
    [["alt", "F6"]],
    [["alt", "F3"]],
    [["ctrl", "alt", "d"]],
    [["ctrl", "alt", "End"]],
    [["ctrl", "alt", "shift", "PageDown"]],
    [["ctrl", "F2"]],
  ])("blocks %j", (keys) => {
    expect(blockedLinuxCombo(parseLinuxKeys(keys))).toMatch(/^Blocked key combination/);
  });

  it.each([
    [["ctrl", "c"]],
    [["ctrl", "w"]],
    [["alt", "f"]],
    [["ctrl", "F5"]],
    [["shift", "tab"]],
    [["escape"]],
  ])("allows %j", (keys) => {
    expect(blockedLinuxCombo(parseLinuxKeys(keys))).toBeUndefined();
  });
});
