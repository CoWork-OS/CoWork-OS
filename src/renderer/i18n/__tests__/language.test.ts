import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saveAppearanceSettings = vi.fn();
let stored: Map<string, string>;

/** A fresh start of the app, with what the last run left in the window's storage. */
async function start(saved: Record<string, string> = {}) {
  stored = new Map(Object.entries(saved));
  vi.resetModules();
  return import("../language");
}

beforeEach(() => {
  saveAppearanceSettings.mockReset().mockResolvedValue({ success: true });
  vi.stubGlobal("window", { electronAPI: { saveAppearanceSettings } });
  vi.stubGlobal("document", { documentElement: { lang: "en" } });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the language of the app", () => {
  it("offers only English outside development builds", async () => {
    expect((await start()).SUPPORTED_LANGUAGES).toEqual(["en", "en-XA"]);

    vi.stubEnv("DEV", false);
    const release = await start({ language: "en-XA" });
    expect(release.SUPPORTED_LANGUAGES).toEqual(["en"]);
    await release.showLanguage("en-XA");
    expect(release.getLanguageState().language).toBe("en");
  });

  it("shows English for a language it doesn't have", async () => {
    const { asSupportedLanguage } = await start();
    for (const saved of ["ja", "zh", "", undefined, null, 7, "toString"]) {
      expect(asSupportedLanguage(saved)).toBe("en");
    }
  });

  it("keeps the region of the system only when it speaks the language", async () => {
    const { localeFor } = await start();
    expect(localeFor("en", "en-GB")).toBe("en-GB");
    expect(localeFor("en", "de-DE")).toBe("en");
    expect(localeFor("de", "en-GB")).toBe("de");
    expect(localeFor("en-XA", "en-GB")).toBe("en-GB");
  });

  it("starts at once in English, also when the saved language is gone", async () => {
    for (const saved of [null, "en", "ja"]) {
      const { startInSavedLanguage } = await start(saved ? { language: saved } : {});
      const render = vi.fn();
      startInSavedLanguage(render);
      expect(render).toHaveBeenCalledOnce();
    }
  });

  it("starts in the saved language, without a render in English first", async () => {
    const { startInSavedLanguage, getLanguageState } = await start({ language: "en-XA" });
    const shown = await new Promise((resolve) =>
      startInSavedLanguage(() => resolve(getLanguageState().language)),
    );
    expect(shown).toBe("en-XA");
    expect(document.documentElement.lang).toBe("en-XA");
  });

  it("starts in English when the window has no storage", async () => {
    const { startInSavedLanguage, showLanguage, getLanguageState } = await start();
    vi.stubGlobal("localStorage", undefined);
    const render = vi.fn();
    startInSavedLanguage(render);
    expect(render).toHaveBeenCalledOnce();
    await showLanguage("en-XA");
    expect(getLanguageState().language).toBe("en-XA");
  });

  it("saves a choice, shows it and remembers it for the next start", async () => {
    const { changeLanguage, getLanguageState } = await start();
    await changeLanguage("en-XA");
    expect(saveAppearanceSettings).toHaveBeenCalledWith({ language: "en-XA" });
    expect(getLanguageState().language).toBe("en-XA");
    expect(stored.get("language")).toBe("en-XA");
  });

  it("keeps the language when the choice can't be saved", async () => {
    const { changeLanguage, getLanguageState } = await start();
    saveAppearanceSettings.mockRejectedValue(new Error("no connection"));
    await changeLanguage("en-XA");
    expect(getLanguageState().language).toBe("en");
    expect(stored.has("language")).toBe(false);
  });

  it("shows the last choice when an earlier one is still loading", async () => {
    const { showLanguage, getLanguageState } = await start();
    await Promise.all([showLanguage("en-XA"), showLanguage("en")]);
    expect(getLanguageState().language).toBe("en");
  });
});

describe("loadTranslations", () => {
  it("loads only the files of the language, and leaves out one that fails", async () => {
    const { loadTranslations } = await start();
    const other = vi.fn();
    const files = {
      "./translations/de/general.ts": async () => ({ default: { home: "Start" } }),
      "./translations/de/tray.ts": async () => Promise.reject(new Error("not found")),
      "./translations/de-AT/general.ts": other,
      "./translations/fr/general.ts": other,
    };
    expect(await loadTranslations("de", files)).toEqual({ general: { home: "Start" }, tray: {} });
    expect(other).not.toHaveBeenCalled();
  });
});
