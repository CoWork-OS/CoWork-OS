import { describe, expect, it } from "vitest";
import { shouldUseNativeWindowFrame } from "../native-window-frame";

describe("shouldUseNativeWindowFrame", () => {
  it("lets every Linux desktop draw its own window buttons", () => {
    expect(shouldUseNativeWindowFrame("linux")).toBe(true);
  });

  it("keeps CoWork's title bar on macOS and Windows", () => {
    expect(shouldUseNativeWindowFrame("darwin")).toBe(false);
    expect(shouldUseNativeWindowFrame("win32")).toBe(false);
  });
});
