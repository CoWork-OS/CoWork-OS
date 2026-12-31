import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TYPOGRAPHY } from "../../../shared/typography";
import { AppearanceSettings } from "../../components/AppearanceSettings";
import { GeneralSettings } from "../../components/GeneralSettings";
import { TraySettings } from "../../components/TraySettings";
import { WorktreeSettings } from "../../components/WorktreeSettings";
import { showLanguage } from "../language";

const noop = () => {};

const generalProps: ComponentProps<typeof GeneralSettings> = {
  commandOutputStyle: "terminal",
  onCommandOutputStyleChange: noop,
  devRunLoggingEnabled: false,
  onDevRunLoggingEnabledChange: noop,
  homeResearchVaultEnabled: false,
  homeNextActionsEnabled: false,
  onHomeResearchVaultEnabledChange: noop,
  onHomeNextActionsEnabledChange: noop,
  todayFeedEnabled: false,
  onTodayFeedEnabledChange: noop,
  costReceiptEnabled: false,
  onCostReceiptEnabledChange: noop,
  subAgentStatsEnabled: false,
  onSubAgentStatsEnabledChange: noop,
  autoOpenTurnOutput: false,
  onAutoOpenTurnOutputChange: noop,
  runningSendMode: "steer",
  onRunningSendModeChange: noop,
  onboardingCompletedAt: "2026-10-12T10:00:00Z",
};

const appearanceProps: ComponentProps<typeof AppearanceSettings> = {
  themeMode: "light",
  visualTheme: "calm",
  accentColor: "cyan",
  transparencyEffectsEnabled: true,
  onThemeChange: noop,
  onVisualThemeChange: noop,
  onAccentChange: noop,
  onTransparencyEffectsEnabledChange: noop,
  uiDensity: "focused",
  onUiDensityChange: noop,
  typography: DEFAULT_TYPOGRAPHY,
  onTypographyChange: noop,
};

const SCREENS = {
  general: () => <GeneralSettings {...generalProps} />,
  appearance: () => <AppearanceSettings {...appearanceProps} />,
  notifications: () => <TraySettings section="notifications" />,
  shortcuts: () => <TraySettings section="shortcuts" />,
  worktree: () => <WorktreeSettings />,
};

/** Names and code, which stay as they are in every language. */
const NOT_TRANSLATED = new Set([
  "English",
  "Test language",
  "SF Pro",
  "Times New Roman",
  "Arial",
  "Georgia",
  "Verdana",
  "Menlo",
  "SF Mono",
  "Courier New",
  "Basso",
  "Blow",
  "Bottle",
  "Frog",
  "Funk",
  "Glass",
  "Hero",
  "Morse",
  "Ping",
  "Pop",
  "Purr",
  "Sosumi",
  "Submarine",
  "Tink",
  "cowork/",
  "[cowork] ",
]);

/** Everything a person can read on the screen or hear from a screen reader. */
function textOf(markup: string): string[] {
  const withoutCode = markup.replace(/<(pre|code)\b.*?<\/\1>/gs, "{code}");
  const labels = [...withoutCode.matchAll(/(?:aria-label|title|placeholder)="([^"]+)"/g)];
  // A sentence can hold an element, so only the tags of blocks and options separate texts.
  const visible = withoutCode
    .replace(/<\/?(?:strong|span)\b[^>]*>/g, "")
    .split(/<[^>]+>/)
    .map((text) => text.trim());
  return [...labels.map((label) => label[1]), ...visible].filter(
    (text) => text && text !== "{code}" && !NOT_TRANSLATED.has(text),
  );
}

beforeEach(() => {
  vi.stubGlobal("navigator", { platform: "MacIntel" });
  vi.stubGlobal("window", {
    electronAPI: { getPlatform: () => "darwin", getTraySettings: noop },
    localStorage: { getItem: () => null },
  });
});

afterEach(async () => {
  await showLanguage("en");
  vi.unstubAllGlobals();
});

describe.each(Object.entries(SCREENS))("the %s settings", (_name, screen) => {
  it("follow the language, with no text left behind in the component", async () => {
    const english = textOf(renderToStaticMarkup(screen()));
    expect(english.length).toBeGreaterThan(5);
    expect(english.filter((text) => text.startsWith("["))).toEqual([]);

    await showLanguage("en-XA");
    const translated = textOf(renderToStaticMarkup(screen()));
    expect(translated).toHaveLength(english.length);
    expect(translated.filter((text) => !/^\[.*~\]$/s.test(text))).toEqual([]);

    await showLanguage("en");
    expect(textOf(renderToStaticMarkup(screen()))).toEqual(english);
  });
});

it("the language picker shows the language in use", async () => {
  const chosen = () =>
    /<option value="([^"]+)" selected="">(?:English|Test language)</.exec(
      renderToStaticMarkup(SCREENS.general()),
    )?.[1];
  expect(chosen()).toBe("en");
  await showLanguage("en-XA");
  expect(chosen()).toBe("en-XA");
});
