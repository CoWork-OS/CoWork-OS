import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  RESIZABLE_DIVIDER_WIDTH,
  RESIZABLE_MAIN_MIN_WIDTH,
  RESIZABLE_SIDEBAR_MIN_WIDTH,
} from "../../utils/resizable-sidebar-layout";

const stylesPath = fileURLToPath(new URL("../../styles/browser-workbench.css", import.meta.url));
// The resizable sidebar is shared by every artifact viewer, so it stays in index.css.
const appStylesPath = fileURLToPath(new URL("../../styles/index.css", import.meta.url));

describe("Browser workbench styles", () => {
  it("keeps sidebar chrome below the app title bar", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.browser-workbench-sidebar\s*\{[^}]*padding-top:\s*var\(--title-bar-height\);/s,
    );
  });

  it("limits the browser sidebar to the same widths as the layout code", () => {
    const source = readFileSync(appStylesPath, "utf8");
    const rule = /\.spreadsheet-resizable-sidebar\s*\{[^}]*\}/s.exec(source)?.[0] ?? "";
    const both = RESIZABLE_MAIN_MIN_WIDTH + RESIZABLE_SIDEBAR_MIN_WIDTH;

    expect(rule).toContain(
      `--workbench-columns: calc(100% - ${RESIZABLE_DIVIDER_WIDTH}px - var(--workbench-reserved-right, 0px));`,
    );
    expect(rule).toContain(`calc(var(--workbench-columns) - ${RESIZABLE_MAIN_MIN_WIDTH}px)`);
    expect(rule).toContain(
      `calc(var(--workbench-columns) * ${RESIZABLE_SIDEBAR_MIN_WIDTH} / ${both})`,
    );
    expect(rule).toContain(
      `min-width: min(${RESIZABLE_SIDEBAR_MIN_WIDTH}px, var(--workbench-max));`,
    );
    expect(rule).toContain("max-width: var(--workbench-max);");
  });

  it("keeps fullscreen chrome below the app title bar", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.browser-workbench-fullscreen\s*\{[^}]*padding-top:\s*var\(--title-bar-height\);/s,
    );
  });

  it("keeps fullscreen tabs close to the left edge", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.browser-workbench-fullscreen\s+\.browser-workbench-header\s*\{[^}]*padding-left:\s*max\(14px,\s*env\(safe-area-inset-left\)\);/s,
    );
  });

  it("renders header button icons with the current theme color", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(/\.browser-workbench-icon-btn svg\s*\{[^}]*stroke:\s*currentColor;/s);
  });

  it("renders the new tab icon with explicit SVG styling", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.browser-workbench-tab-add svg\s*\{[^}]*stroke:\s*currentColor;[^}]*opacity:\s*1;/s,
    );
  });

  it("renders close tab icons without native button chrome", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(
      /\.browser-workbench-tab-close\s*\{[^}]*border:\s*0;[^}]*background:\s*transparent;/s,
    );
    expect(source).toMatch(
      /\.browser-workbench-tab-close svg\s*\{[^}]*stroke:\s*currentColor;[^}]*opacity:\s*1;/s,
    );
  });

  it("styles live browser annotations as an overlay with pins and composer", () => {
    const source = readFileSync(stylesPath, "utf8");

    expect(source).toMatch(/\.browser-workbench-webview-frame\s*\{[^}]*position:\s*relative;/s);
    expect(source).toMatch(/\.browser-live-annotation-layer\s*\{[^}]*cursor:\s*crosshair;/s);
    expect(source).toMatch(/\.browser-live-annotation-box\s*\{[^}]*border:\s*2px solid #0ea5e9;/s);
    expect(source).toContain(".browser-live-annotation-pin");
    expect(source).toContain(".browser-live-annotation-composer");
  });
});
