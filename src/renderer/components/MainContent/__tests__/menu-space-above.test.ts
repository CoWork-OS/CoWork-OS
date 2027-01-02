import { describe, expect, it } from "vitest";

import { menuSpaceAbove } from "../use-menu-space-above";

describe("space for the composer's options menu", () => {
  it("ends below the title bar", () => {
    expect(menuSpaceAbove(500, 38)).toBe(450);
  });

  it("keeps a few rows visible when there is almost no room", () => {
    expect(menuSpaceAbove(60, 38)).toBe(120);
  });
});
