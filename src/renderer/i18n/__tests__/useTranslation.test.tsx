import { DEFAULT_TYPOGRAPHY } from "../../../shared/typography";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceSettings } from "../../components/AppearanceSettings";
import { OnboardingLanguagePicker } from "../../components/Onboarding/OnboardingLanguagePicker";
import { changeLanguage, getLanguage, prepareLanguageRestore, subscribeLanguage } from "../index";
import { confirmNameRef, llmSelectedLine, resolveRef, translateList } from "../catalog";

// Server rendering reads the getServerSnapshot branch of useSyncExternalStore, which always
// returns the default language. Point the hook at the live store snapshot instead so these
// tests exercise the same read path a mounted client re-render takes after a language change.
vi.mock("../useLanguage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../useLanguage")>();
  const { getLanguage: readLanguage } = await import("../index");
  return {
    ...actual,
    useLanguage: () => readLanguage(),
  };
});

const noop = () => undefined;
const appearanceProps: ComponentProps<typeof AppearanceSettings> = {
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

describe("language store", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
    vi.unstubAllGlobals();
  });

  it("notifies subscribers synchronously so mounted views re-render", async () => {
    await changeLanguage("en");
    const seen: string[] = [];
    const unsubscribe = subscribeLanguage(() => seen.push(getLanguage()));
    await changeLanguage("es-ES");
    expect(seen).toEqual(["es-ES"]);
    await changeLanguage("en");
    expect(seen).toEqual(["es-ES", "en"]);
    unsubscribe();
  });

  it("does not let a late settings restore overwrite a newer selection", async () => {
    const restore = prepareLanguageRestore();
    await changeLanguage("es-ES");
    restore("en");
    expect(getLanguage()).toBe("es-ES");
  });
});

describe("onboarding language picker across en → es-ES → en", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
  });

  it("re-resolves the view text and lang on every language change", async () => {
    await changeLanguage("en");
    const before = renderToStaticMarkup(createElement(OnboardingLanguagePicker));
    expect(before).toContain('lang="es-ES"');
    expect(before).toContain('aria-label="Cambiar a Español (España)"');

    await changeLanguage("es-ES");
    const during = renderToStaticMarkup(createElement(OnboardingLanguagePicker));
    expect(during).toContain('lang="en"');
    expect(during).toContain('aria-label="Switch to English"');
    expect(during).not.toBe(before);

    await changeLanguage("en");
    const after = renderToStaticMarkup(createElement(OnboardingLanguagePicker));
    expect(after).toBe(before);
  });
});

describe("Appearance settings across en → es-ES → en", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
    vi.unstubAllGlobals();
  });

  it("re-resolves panel text, labels and lang on every language change", async () => {
    vi.stubGlobal("window", {});
    await changeLanguage("en");
    const before = renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps));
    expect(before).toContain('class="appearance-settings" lang="en"');
    expect(before).toContain("<h3>Appearance</h3>");
    expect(before).toContain("<h4>Language</h4>");
    expect(before).toContain('aria-label="Blue"');

    await changeLanguage("es-ES");
    const during = renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps));
    expect(during).toContain('class="appearance-settings" lang="es-ES"');
    expect(during).toContain("<h3>Apariencia</h3>");
    expect(during).toContain("<h4>Idioma</h4>");
    expect(during).toContain('aria-label="Azul"');
    expect(during).not.toContain("<h3>Appearance</h3>");

    await changeLanguage("en");
    const after = renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps));
    expect(after).toBe(before);
  });

  it("keeps native language names and command names unchanged in both languages", async () => {
    vi.stubGlobal("window", {});
    for (const language of ["en", "es-ES"] as const) {
      await changeLanguage(language);
      const markup = renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps));
      expect(markup).toContain('lang="en">English</span>');
      expect(markup).toContain('lang="es-ES">Español (España)</span>');
      expect(markup).toContain("<code>npm run dev</code>");
      expect(markup).toContain("<code>logs/</code>");
    }
  });

  // Static-render test (renderToStaticMarkup): the rich-text developer note keeps its full
  // sentence with the <code> elements interleaved in the order each language's template
  // dictates, and no raw {param} marker leaks into the markup.
  it("renders the full developerDesktop sentence with <code> elements in order, per language", async () => {
    vi.stubGlobal("window", {});
    // React's server renderer may insert <!-- --> between text and elements; strip them so
    // the assertion reads the visible sentence.
    const visible = (html: string) => html.replace(/<!-- -->/g, "");

    await changeLanguage("en");
    const en = visible(renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps)));
    expect(en).toContain(
      "When enabled, <code>npm run dev</code> writes redacted text and structured JSONL logs to <code>logs/</code> with automatic cleanup.",
    );

    await changeLanguage("es-ES");
    const es = visible(renderToStaticMarkup(createElement(AppearanceSettings, appearanceProps)));
    expect(es).toContain(
      "Cuando está activado, <code>npm run dev</code> guarda registros de texto con datos sensibles ocultos y registros JSONL estructurados en <code>logs/</code> con limpieza automática.",
    );
    expect(es).not.toContain("{command}");
    expect(es).not.toContain("{logsDir}");
  });
});

// The mounted onboarding flow stores a CatalogRef and re-resolves it in an effect when the
// language changes. This repo's tests run in a node environment without jsdom or
// @testing-library, so a real DOM mount is not available here; these tests pin the
// re-resolution contract the mounted view relies on (the same stored ref yields the new
// language's text) rather than a mounted component instance.
describe("deferred re-resolution across a language change", () => {
  afterEach(() => {
    prepareLanguageRestore()(undefined);
  });

  it("re-resolves a previously shown phrase when the language changes", async () => {
    await changeLanguage("en");
    const ref = confirmNameRef("Nova");
    const before = resolveRef(getLanguage(), ref);
    expect(before).toBe("Nova. Great choice. I'll carry that into every conversation.");

    await changeLanguage("es-ES");
    const after = resolveRef(getLanguage(), ref);
    expect(after).toBe("Nova. Buena elección. Lo tendré en cuenta en cada conversación.");
    expect(after).not.toBe(before);

    await changeLanguage("en");
    expect(resolveRef(getLanguage(), ref)).toBe(before);
  });

  it("re-resolves a provider line and an indexed list line in the new language", async () => {
    await changeLanguage("en");
    expect(llmSelectedLine(getLanguage(), "groq")).toBe("Groq. Speedy and efficient.");
    expect(translateList(getLanguage(), "onboarding.script.greeting")[0]).toBe("Initializing...");

    await changeLanguage("es-ES");
    expect(llmSelectedLine(getLanguage(), "groq")).toBe("Groq. Rápido y eficiente.");
    expect(translateList(getLanguage(), "onboarding.script.greeting")[0]).toBe("Inicializando...");
  });
});
