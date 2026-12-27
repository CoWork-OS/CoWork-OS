import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  let settings: { language?: unknown } = {};
  let secureInitialized = true;
  const listeners = new Set<(settings: { language?: unknown }) => void>();
  return {
    get settings() {
      return settings;
    },
    set settings(value: { language?: unknown }) {
      settings = value;
    },
    get secureInitialized() {
      return secureInitialized;
    },
    set secureInitialized(value: boolean) {
      secureInitialized = value;
    },
    listeners,
    loadSettings: vi.fn(() => settings),
    onChange: vi.fn((listener: (settings: { language?: unknown }) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
    isInitialized: vi.fn(() => secureInitialized),
    emit(next: { language?: unknown }) {
      settings = next;
      for (const listener of listeners) listener(next);
    },
  };
});

vi.mock("../../settings/appearance-manager", () => ({
  AppearanceManager: {
    loadSettings: mocks.loadSettings,
    onChange: mocks.onChange,
  },
}));

vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: {
    isInitialized: mocks.isInitialized,
  },
}));

import { currentDesktopLanguage, watchDesktopLanguage } from "../current-language";

describe("currentDesktopLanguage", () => {
  beforeEach(() => {
    mocks.settings = {};
    mocks.secureInitialized = true;
    mocks.listeners.clear();
    vi.clearAllMocks();
  });

  it("reads and normalizes the persisted appearance preference", () => {
    expect(currentDesktopLanguage()).toBe("en");
    mocks.settings = { language: "es-ES" };
    expect(currentDesktopLanguage()).toBe("es-ES");
    mocks.settings = { language: "fr" };
    expect(currentDesktopLanguage()).toBe("en");
    mocks.settings = { language: undefined };
    expect(currentDesktopLanguage()).toBe("en");
  });

  it("returns the default without touching AppearanceManager before the settings DB is open", () => {
    // Startup order: native UI can be built before SecureSettingsRepository is
    // initialized. Reading AppearanceManager then would cache the defaults and
    // hide the persisted settings for the rest of the run.
    mocks.secureInitialized = false;
    mocks.settings = { language: "es-ES" };
    expect(currentDesktopLanguage()).toBe("en");
    expect(mocks.loadSettings).not.toHaveBeenCalled();

    // Once the database is open, the persisted preference is read normally.
    mocks.secureInitialized = true;
    expect(currentDesktopLanguage()).toBe("es-ES");
    expect(mocks.loadSettings).toHaveBeenCalled();
  });
});

describe("watchDesktopLanguage", () => {
  beforeEach(() => {
    mocks.settings = {};
    mocks.secureInitialized = true;
    mocks.listeners.clear();
    vi.clearAllMocks();
  });

  it("fires only when the normalized language actually changes", () => {
    const seen: string[] = [];
    const stop = watchDesktopLanguage((language) => seen.push(language));
    expect(seen).toEqual([]);

    // Same language, other settings changed: no event.
    mocks.emit({ language: "en" });
    mocks.emit({});
    expect(seen).toEqual([]);

    mocks.emit({ language: "es-ES" });
    expect(seen).toEqual(["es-ES"]);

    // An unsupported value normalizes back to the default: one more event.
    mocks.emit({ language: "fr" });
    expect(seen).toEqual(["es-ES", "en"]);

    // Repeating the same normalized language does not fire again.
    mocks.emit({ language: "en" });
    expect(seen).toEqual(["es-ES", "en"]);
    stop();
  });

  it("stops firing after unsubscribe", () => {
    const seen: string[] = [];
    const stop = watchDesktopLanguage((language) => seen.push(language));
    stop();
    mocks.emit({ language: "es-ES" });
    expect(seen).toEqual([]);
  });

  it("tracks the language current at subscription time", () => {
    mocks.settings = { language: "es-ES" };
    const seen: string[] = [];
    watchDesktopLanguage((language) => seen.push(language));
    mocks.emit({ language: "es-ES" });
    expect(seen).toEqual([]);
    mocks.emit({ language: "en" });
    expect(seen).toEqual(["en"]);
  });
});
