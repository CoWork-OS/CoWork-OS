import { DEFAULT_TYPOGRAPHY } from "../../../shared/typography";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useLanguage } from "../../i18n/useLanguage";
import { AppearanceSettings } from "../AppearanceSettings";

vi.mock("../../i18n/useLanguage", () => ({ useLanguage: vi.fn() }));

const noop = () => undefined;
const props: ComponentProps<typeof AppearanceSettings> = {
  themeMode: "system",
  visualTheme: "warm",
  accentColor: "blue",
  transparencyEffectsEnabled: false,
  uiDensity: "focused",
  typography: DEFAULT_TYPOGRAPHY,
  onTypographyChange: () => {},
  commandOutputStyle: "terminal",
  devRunLoggingEnabled: false,
  homeResearchVaultEnabled: false,
  homeNextActionsEnabled: false,
  todayFeedEnabled: false,
  costReceiptEnabled: false,
  subAgentStatsEnabled: false,
  autoOpenTurnOutput: false,
  runningSendMode: "queue",
  onThemeChange: noop,
  onVisualThemeChange: noop,
  onAccentChange: noop,
  onTransparencyEffectsEnabledChange: noop,
  onUiDensityChange: noop,
  onCommandOutputStyleChange: noop,
  onDevRunLoggingEnabledChange: noop,
  onHomeResearchVaultEnabledChange: noop,
  onHomeNextActionsEnabledChange: noop,
  onTodayFeedEnabledChange: noop,
  onCostReceiptEnabledChange: noop,
  onSubAgentStatsEnabledChange: noop,
  onAutoOpenTurnOutputChange: noop,
  onRunningSendModeChange: noop,
};

describe("AppearanceSettings localization", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses Spanish text and accessible labels without changing command names", () => {
    vi.stubGlobal("window", {});
    vi.mocked(useLanguage).mockReturnValue("es-ES");

    const markup = renderToStaticMarkup(createElement(AppearanceSettings, props));
    expect(markup).toContain('class="appearance-settings" lang="es-ES"');
    expect(markup).toContain("<h3>Apariencia</h3>");
    expect(markup).toContain("<h4>Idioma</h4>");
    expect(markup).toContain('aria-label="Azul" aria-pressed="true"');
    expect(markup).toContain("<code>npm run dev</code>");
    expect(markup).toContain("<code>logs/</code>");
    expect(markup).not.toContain("<h3>Appearance</h3>");
  });

  it("retains the original English and localized text is scoped to the panel", () => {
    vi.stubGlobal("window", {});
    vi.mocked(useLanguage).mockReturnValue("en");

    const markup = renderToStaticMarkup(createElement(AppearanceSettings, props));
    expect(markup).toContain('class="appearance-settings" lang="en"');
    expect(markup).toContain("<h3>Appearance</h3>");
    expect(markup).toContain("<h4>Language</h4>");
    expect(markup).toContain('aria-label="Blue" aria-pressed="true"');
    expect(markup).toContain('lang="es-ES">Español (España)</span>');
  });
});
