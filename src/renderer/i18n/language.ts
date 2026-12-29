import { useSyncExternalStore } from "react";

/** Stands in for a real translation in development builds. See test-language.ts. */
export const TEST_LANGUAGE = "en-XA";

/** Every language, named in its own words. */
export const LANGUAGE_NAMES = {
  en: "English",
  [TEST_LANGUAGE]: "Test language",
} as const;

export type SupportedLanguage = keyof typeof LANGUAGE_NAMES;

/** The languages a person can choose. */
export const SUPPORTED_LANGUAGES = (Object.keys(LANGUAGE_NAMES) as SupportedLanguage[]).filter(
  (language) => language !== TEST_LANGUAGE || import.meta.env.DEV,
);

/** One translated file: its messages by key. */
export type TranslatedMessages = Readonly<Record<string, unknown>>;

export interface LanguageState {
  language: SupportedLanguage;
  /** For `Intl`, so dates and numbers match the words around them. */
  locale: string;
  /** The translated files by the name of the English file they translate. */
  translations: Readonly<Record<string, TranslatedMessages>>;
}

type TranslationFiles = Record<string, () => Promise<unknown>>;

/** Only the chosen language's files are ever loaded. */
const TRANSLATION_FILES: TranslationFiles = import.meta.glob("./translations/*/*.ts");

/** A copy of the saved language that can be read before the first render. */
const STARTUP_KEY = "language";

let state: LanguageState = { language: "en", locale: localeFor("en"), translations: {} };
let latestRequest = 0;
const listeners = new Set<() => void>();

/** The system's own region when it speaks the language ("en-GB"), else just the language. */
export function localeFor(
  language: string,
  systemLocale = new Intl.DateTimeFormat().resolvedOptions().locale,
): string {
  const [base] = language.split("-");
  return systemLocale.split("-")[0] === base ? systemLocale : language;
}

/** English for anything this version has no language for, such as a value an older one saved. */
export function asSupportedLanguage(value: unknown): SupportedLanguage {
  return SUPPORTED_LANGUAGES.find((language) => language === value) ?? "en";
}

/** Loads a language's files. The messages of a file that fails to load stay English. */
export async function loadTranslations(
  language: string,
  files: TranslationFiles = TRANSLATION_FILES,
): Promise<LanguageState["translations"]> {
  const folder = `./translations/${language}/`;
  const loaded = await Promise.all(
    Object.entries(files)
      .filter(([path]) => path.startsWith(folder))
      .map(async ([path, load]) => {
        const file = (await load().catch(() => null)) as { default?: TranslatedMessages } | null;
        return [path.slice(folder.length, -".ts".length), file?.default ?? {}] as const;
      }),
  );
  return Object.fromEntries(loaded);
}

export function getLanguageState(): LanguageState {
  return state;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLanguageState(): LanguageState {
  return useSyncExternalStore(subscribe, getLanguageState, getLanguageState);
}

/** Shows a saved language, on every screen that is open. */
export async function showLanguage(saved: unknown): Promise<void> {
  const language = asSupportedLanguage(saved);
  const request = ++latestRequest;
  if (language === state.language) return;
  const translations = await loadTranslations(language);
  // Another language may have been chosen while this one loaded.
  if (request !== latestRequest) return;
  state = { language, locale: localeFor(language), translations };
  if (typeof document !== "undefined") document.documentElement.lang = language;
  try {
    localStorage.setItem(STARTUP_KEY, language);
  } catch {
    // Without it the next start shows English until the settings have loaded.
  }
  for (const listener of listeners) listener();
}

/**
 * Runs `start` once the language of the last run is ready, so the first render is not in
 * English. In English that is at once.
 */
export function startInSavedLanguage(start: () => void): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STARTUP_KEY);
  } catch {
    // Start in English.
  }
  if (asSupportedLanguage(saved) === "en") start();
  else void showLanguage(saved).finally(start);
}

/** Saves the language, then shows it. If it can't be saved, the language stays as it was. */
export async function changeLanguage(language: SupportedLanguage): Promise<void> {
  try {
    await window.electronAPI.saveAppearanceSettings({ language });
  } catch {
    return;
  }
  await showLanguage(language);
}
