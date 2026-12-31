import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TraySettings } from "../TraySettings";

function render(section: "app" | "notifications", platform: string, extra: object = {}): string {
  vi.stubGlobal("window", { electronAPI: { getPlatform: () => platform }, ...extra });
  return renderToStaticMarkup(<TraySettings section={section} />);
}

describe("TraySettings on Linux", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("offers the tray icon and says what GNOME needs", () => {
    const html = render("app", "linux");
    expect(html).toContain("Show system tray icon");
    expect(html).toContain("AppIndicator");
    expect(html).toContain("by opening CoWork OS again");
    expect(html).not.toContain("Dock");
    expect(render("app", "win32")).not.toContain("AppIndicator");
  });

  it("offers alerts without the sounds only macOS has", () => {
    const html = render("notifications", "linux");
    expect(html).toContain("Banner notifications");
    expect(html).not.toContain("macOS");
  });

  it("offers nothing in a browser whose host has no desktop", () => {
    const html = render("notifications", "linux", {
      coworkBrowserHost: true,
      coworkBrowserHostInfo: { desktopMethods: {} },
    });
    expect(html).toContain("available on this system yet");
  });
});
