import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => fs.readFileSync(path.resolve(__dirname, file), "utf8");

describe("the name in the full-window picture and video viewers", () => {
  it("starts to the right of the macOS window buttons", () => {
    const buttonsAt = /trafficLightPosition: \{ x: (\d+), y: 18 \}/.exec(
      read("../../../electron/main.ts"),
    );
    const rule =
      /html\.platform-darwin:not\(\.platform-native-frame\)[^{}]*\.image-lightbox-topbar\s*\{\s*padding-left: (\d+)px/.exec(
        read("../image-lightbox.css"),
      );
    // Three buttons of 14 px, 20 to 23 px apart depending on the macOS version.
    expect(Number(rule?.[1])).toBeGreaterThanOrEqual(Number(buttonsAt?.[1]) + 2 * 23 + 14);
  });
});
