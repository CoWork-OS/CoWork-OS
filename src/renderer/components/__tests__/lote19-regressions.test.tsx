import { DEFAULT_TYPOGRAPHY } from "../../../shared/typography";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { changeLanguage, prepareLanguageRestore } from "../../i18n/index";
import { AppearanceSettings } from "../AppearanceSettings";
import { ChannelOwnerSettings } from "../ChannelOwnerSettings";
import { ResearchChannelsSettings } from "../ResearchChannelsSettings";
import type { ChannelData } from "../../../shared/types";

vi.mock("../../i18n/useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../i18n/useLanguage")>();
  const { getLanguage: readLanguage } = await import("../../i18n/index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

afterEach(() => {
  prepareLanguageRestore()(undefined);
  vi.unstubAllGlobals();
});

const telegramChannel = {
  id: "ch-tg-1",
  type: "telegram",
  name: "QA Telegram",
  enabled: false,
  status: "disconnected",
  config: {},
  securityConfig: { mode: "pairing", allowedUsers: [] },
  createdAt: 0,
  updatedAt: 0,
} as unknown as ChannelData;

describe("Lote 19 QA regressions", () => {
  it("formats setup wizard completion date using the active language", async () => {
    vi.stubGlobal("window", { coworkBrowserHost: false });
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      createElement(AppearanceSettings, {
        themeMode: "light",
        visualTheme: "calm",
        accentColor: "teal",
        transparencyEffectsEnabled: false,
        onThemeChange: () => {},
        onVisualThemeChange: () => {},
        onAccentChange: () => {},
        onTransparencyEffectsEnabledChange: () => {},
        uiDensity: "focused",
        typography: DEFAULT_TYPOGRAPHY,
        onTypographyChange: () => {},
        onUiDensityChange: () => {},
        commandOutputStyle: "terminal",
        onCommandOutputStyleChange: () => {},
        devRunLoggingEnabled: false,
        onDevRunLoggingEnabledChange: () => {},
        homeResearchVaultEnabled: false,
        homeNextActionsEnabled: false,
        onHomeResearchVaultEnabledChange: () => {},
        onHomeNextActionsEnabledChange: () => {},
        todayFeedEnabled: false,
        onTodayFeedEnabledChange: () => {},
        costReceiptEnabled: false,
        onCostReceiptEnabledChange: () => {},
        subAgentStatsEnabled: false,
        onSubAgentStatsEnabledChange: () => {},
        autoOpenTurnOutput: false,
        onAutoOpenTurnOutputChange: () => {},
        runningSendMode: "steer",
        onRunningSendModeChange: () => {},
        onShowOnboarding: () => {},
        onboardingCompletedAt: "2026-12-26T10:00:00.000Z",
      }),
    );
    expect(html).toContain("diciembre");
    expect(html).not.toContain("December");
  });

  it("renders a space between the Research Channels heading and collapsible arrow", async () => {
    await changeLanguage("es-ES");
    const html = renderToStaticMarkup(
      createElement(ResearchChannelsSettings, {
        channelId: "ch-tg-1",
        channelConfig: {},
        onConfigChange: async () => {},
        channelType: "telegram",
      }),
    );
    expect(html).toContain('Canales de investigación <span class="collapsible-arrow">');
  });

  it("localizes gateway owner ID hint in ChannelOwnerSettings", async () => {
    await changeLanguage("es-ES");
    const htmlEs = renderToStaticMarkup(
      createElement(ChannelOwnerSettings, {
        channel: telegramChannel,
        users: [],
        onSaved: () => {},
      }),
    );
    expect(htmlEs).toContain("Tu ID numérico de usuario de Telegram");
    expect(htmlEs).not.toContain("Your numeric Telegram user ID");

    await changeLanguage("en");
    const htmlEn = renderToStaticMarkup(
      createElement(ChannelOwnerSettings, {
        channel: telegramChannel,
        users: [],
        onSaved: () => {},
      }),
    );
    expect(htmlEn).toContain("Your numeric Telegram user ID");
  });
});
