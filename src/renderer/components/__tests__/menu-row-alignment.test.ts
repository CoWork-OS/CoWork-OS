import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), "utf8");

describe("Menu rows", () => {
  // Every button centers its content (right-panel.css), and text-align does not undo that.
  it.each([
    ["file-action-menu.css", ".file-action-menu button"],
    ["../styles/browser-workbench.css", ".browser-workbench-tab-menu button"],
    ["bot-work.css", ".bot-work-dialog .bot-work-menu-list button"],
    ["AgentsHubPanel.tsx", ".agents-agent-action-menu button"],
  ])("%s starts each row at the left edge", (path, selector) => {
    const source = read(path);
    const start = source.indexOf(`${selector} {`);
    expect(start).toBeGreaterThan(-1);
    const rule = source.slice(start, source.indexOf("}", start));
    expect(rule).toMatch(/justify-content:\s*(flex-)?start;/);
  });
});

describe("The title bar on Windows", () => {
  it("keeps its icons on one line with the window buttons", () => {
    const source = read("../styles/index.css");
    const general = source.indexOf("\n.title-bar-actions {");
    const windows = source.indexOf("html.platform-win32 .title-bar-actions {");
    expect(general).toBeGreaterThan(-1);
    expect(source.slice(windows, source.indexOf("}", windows))).toContain("padding-top: 0;");
  });
});
