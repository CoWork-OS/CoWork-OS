import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { ComponentProps } from "react";
import { prerenderToNodeStream } from "react-dom/static";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, getLanguage } from "../../i18n";
import { translate } from "../../i18n/catalog";
import { Settings } from "../Settings";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead so these
// tests exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../../i18n/useLanguage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../i18n/useLanguage")>()),
  useLanguage: () => getLanguage(),
}));

const settingsSource = readFileSync(
  fileURLToPath(new URL("../Settings.tsx", import.meta.url)),
  "utf8",
);

async function renderSettings(initialTab: string): Promise<string> {
  const { prelude } = await prerenderToNodeStream(
    <Settings {...({ initialTab } as ComponentProps<typeof Settings>)} />,
  );
  return await new Promise<string>((resolve, reject) => {
    let html = "";
    prelude.on("data", (chunk: Buffer) => (html += chunk.toString("utf8")));
    prelude.on("end", () => resolve(html));
    prelude.on("error", reject);
  });
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await changeLanguage("en");
});

describe("settings more-channels header", () => {
  it.each([
    ["en", "More Channels", "Configure additional messaging platforms"],
    ["es-ES", "Más canales", "Configura otras plataformas de mensajería"],
  ] as const)(
    "renders the more-channels header through the actual Settings container in %s",
    async (language, heading, description) => {
      vi.stubGlobal("window", { electronAPI: {}, localStorage: { getItem: () => null } });
      await changeLanguage(language);
      const html = await renderSettings("morechannels");
      expect(html).toMatch(new RegExp(`more-channels-header[^>]*lang="${language}"`));
      expect(html).toContain(`<h2>${heading}</h2>`);
      expect(html).toContain(description);
      expect(translate(language, "settings.navigation.tabs.morechannels")).toBe(heading);
      expect(translate(language, "settings.channels.panel.description")).toBe(description);
    },
  );

  it("wires the header to the catalog instead of the legacy channels adapter", () => {
    expect(settingsSource).toContain('className="more-channels-header" lang={language}');
    expect(settingsSource).toContain('<h2>{t("settings.navigation.tabs.morechannels")}</h2>');
    expect(settingsSource).toContain('{t("settings.channels.panel.description")}');
    expect(settingsSource).not.toContain("channelsCopy.moreChannels");
  });
});
