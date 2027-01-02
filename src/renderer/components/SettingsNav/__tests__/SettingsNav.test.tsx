import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hostIsMac, withOfferedTabs } from "../imessage-offer";
import { SettingsPageHeader } from "../SettingsPageHeader";
import { SETTINGS_PAGES } from "../settings-pages";

const page = (id: string) => {
  const found = SETTINGS_PAGES.find((entry) => entry.id === id);
  if (!found) throw new Error(`No settings page "${id}"`);
  return found;
};

const header = (id: string, unavailable: readonly string[] = []) => {
  const shown = page(id);
  return renderToStaticMarkup(
    createElement(SettingsPageHeader, {
      page: shown,
      target: shown.tabs[0].target,
      onSelect: () => {},
      unavailableReason: (target) =>
        unavailable.includes(target.tab) ? "Only in the desktop app" : undefined,
    }),
  );
};

describe("iMessage in the channel list", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is left out where it is not offered", () => {
    const labels = (offered: boolean) =>
      withOfferedTabs(page("channels"), offered).tabs.map((tab) => tab.label);
    expect(labels(true)).toContain("iMessage");
    expect(labels(false)).toEqual(labels(true).filter((label) => label !== "iMessage"));
  });

  it("goes by the computer that runs CoWork OS, not by the browser's", () => {
    vi.stubGlobal("navigator", { platform: "MacIntel" });
    vi.stubGlobal("window", { electronAPI: { getPlatform: () => "win32" } });
    expect(hostIsMac()).toBe(false);
    vi.stubGlobal("navigator", { platform: "Win32" });
    vi.stubGlobal("window", { electronAPI: { getPlatform: () => "darwin" } });
    expect(hostIsMac()).toBe(true);
  });
});

describe("settings page header", () => {
  it("shows the page title and a tab for each part, with the open one marked", () => {
    const html = header("security");
    expect(html).toContain("<h2>Security</h2>");
    expect(html.match(/data-settings-target=/g)).toHaveLength(4);
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });

  it("shows no tabs on a page with one part", () => {
    expect(header("general")).not.toContain("data-settings-target");
  });

  it("disables a tab the host has no service for, and says which", () => {
    const html = header("security", ["policies"]);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toContain("Only in the desktop app: Organization.");
    expect(header("security")).not.toContain("Only in the desktop app");
  });
});
