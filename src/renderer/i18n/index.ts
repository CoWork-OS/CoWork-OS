export const SUPPORTED_LANGUAGES = ["en", "es-ES"] as const;
export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const LANGUAGE_NAMES: Record<SupportedLanguage, string> = {
  en: "English",
  "es-ES": "Español (España)",
};

export const DEFAULT_LANGUAGE: SupportedLanguage = "en";

let language: SupportedLanguage = DEFAULT_LANGUAGE;
let selectionVersion = 0;
const listeners = new Set<() => void>();

export function getLanguage(): SupportedLanguage {
  return language;
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function publishLanguage(next: SupportedLanguage): void {
  if (language === next) return;
  language = next;
  for (const listener of listeners) listener();
}

// Take the snapshot before requesting appearance settings so a late response
// cannot overwrite a choice already made while settings were loading.
export function prepareLanguageRestore(): (saved: unknown) => void {
  const version = selectionVersion;
  return (saved) => {
    if (version !== selectionVersion) return;
    publishLanguage(saved === "es-ES" ? saved : DEFAULT_LANGUAGE);
  };
}

export async function changeLanguage(lang: SupportedLanguage): Promise<void> {
  selectionVersion += 1;
  publishLanguage(lang);
  try {
    if (typeof window !== "undefined" && window.electronAPI?.saveAppearanceSettings) {
      await window.electronAPI.saveAppearanceSettings({ language: lang });
    }
  } catch {
    // Keep using the selected language for this session if saving fails.
  }
}
