/**
 * Language contract for the desktop (main-process) UI.
 *
 * The renderer owns its own copy of this contract in `src/renderer/i18n/index.ts`
 * (batch INT-4); the main process normalizes the persisted
 * `AppearanceSettings.language` string here instead of importing renderer code.
 * Keep the two in sync: same supported list, same default, same normalization.
 */

export const SUPPORTED_LANGUAGES = ["en", "es-ES"] as const;

export type SupportedLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: SupportedLanguage = "en";

/**
 * Coerces a persisted preference to a supported language. Anything that is not
 * exactly a supported tag (missing, legacy, another locale) falls back to the
 * default, matching the renderer's restore behavior.
 */
export function normalizeLanguage(value: unknown): SupportedLanguage {
  return value === "es-ES" ? "es-ES" : DEFAULT_LANGUAGE;
}
