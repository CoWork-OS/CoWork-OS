import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const app = readFileSync(resolve(__dirname, "../../App.tsx"), "utf8");
const prefetched = app.slice(
  app.indexOf("const IDLE_PREFETCHED_SCREENS = ["),
  app.indexOf("const IDLE_PREFETCH_DELAY_MS"),
);

describe("loading screens", () => {
  it("loads every screen ahead of its first open", () => {
    // Shown at startup, or only before the app itself.
    const startup = ["MainContent", "Onboarding", "WebAccessClient"];
    const screens = [...app.matchAll(/const (\w+) = preloadableLazy\(/g)].map((match) => match[1]);
    expect(screens).toEqual(expect.arrayContaining(["LibraryPanel", "BuildPanel", "ChangesPane"]));
    const missing = screens.filter(
      (screen) => !startup.includes(screen) && !prefetched.includes(`${screen}.preload,`),
    );
    expect(missing).toEqual([]);
  });

  it("shows no bare text while a screen or pane loads", () => {
    expect(app).not.toMatch(/>\s*Loading(\.\.\.|…)\s*</);
  });
});
