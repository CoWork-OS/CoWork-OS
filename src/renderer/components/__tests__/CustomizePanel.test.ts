import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { translate } from "../../i18n/catalog";

const componentPath = fileURLToPath(new URL("../CustomizePanel.tsx", import.meta.url));

describe("CustomizePanel styling", () => {
  it("keeps Feature Packs aligned with the Devices panel visual language", () => {
    const source = readFileSync(componentPath, "utf8");

    expect(source).toContain("animation: dp-fade-in 0.24s var(--ease-out)");
    expect(source).toContain("border-radius: var(--radius-xl)");
    expect(source).toContain("box-shadow: var(--shadow-lg), var(--shadow-glow)");
    expect(source).toContain(
      "background: linear-gradient(135deg, var(--color-bg-glass) 0%, var(--color-accent-subtle) 100%)",
    );
    expect(source).toContain("transform: translateX(4px)");
  });

  it("disables pack, skill, and quarantine mutations when browser methods are unavailable", () => {
    const source = readFileSync(componentPath, "utf8");

    expect(source).toContain("!canTogglePack");
    expect(source).toContain("!canTogglePackSkill");
    expect(source).toContain("!canRetryQuarantinedImport");
    expect(source).toContain("!canRemoveQuarantinedImport");
    expect(source).toContain("settings.extensions.packs.sidebar.browserHostToggle");
    expect(source).toContain("settings.extensions.packs.sidebar.browserHostReadOnly");
    expect(translate("en", "settings.extensions.packs.sidebar.browserHostToggle")).toContain(
      "toggle pack and skill states",
    );
    expect(translate("en", "settings.extensions.packs.sidebar.browserHostToggle")).toContain(
      "Installing, importing, and creating packs requires the desktop app.",
    );
    expect(source).toContain("activePackQuarantined");
  });
});
