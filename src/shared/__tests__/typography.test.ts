import { describe, expect, it } from "vitest";

import { DEFAULT_TYPOGRAPHY, defaultMonospaceFont, normalizeTypography } from "../typography";

const fontFor = (monospaceFont: string, platform: string) =>
  normalizeTypography({ monospaceFont }, DEFAULT_TYPOGRAPHY, platform).monospaceFont;

describe("the code font", () => {
  it("starts as one that comes with the computer", () => {
    for (const mac of ["darwin", "MacIntel"]) expect(defaultMonospaceFont(mac)).toBe("menlo");
    for (const windows of ["win32", "Win32"])
      expect(defaultMonospaceFont(windows)).toBe("consolas");
    for (const linux of ["linux", "Linux x86_64"])
      expect(defaultMonospaceFont(linux)).toBe("system");
  });

  it("replaces a saved macOS font on a computer without it", () => {
    expect(fontFor("menlo", "win32")).toBe("consolas");
    expect(fontFor("sfMono", "linux")).toBe("system");
    expect(fontFor("menlo", "darwin")).toBe("menlo");
  });

  it("keeps a font the person chose", () => {
    expect(fontFor("courier", "win32")).toBe("courier");
    expect(fontFor("dejavu", "linux")).toBe("dejavu");
  });
});
