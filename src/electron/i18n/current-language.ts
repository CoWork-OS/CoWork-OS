import { SecureSettingsRepository } from "../database/SecureSettingsRepository";
import { AppearanceManager } from "../settings/appearance-manager";
import { DEFAULT_LANGUAGE, normalizeLanguage, type SupportedLanguage } from "./language";

/**
 * The desktop UI language: the persisted `AppearanceSettings.language`
 * preference, normalized. This is the only language state the main process
 * reads; there is no second store and no new IPC channel. Resolve it when
 * emitting UI (a menu build, a dialog, a notification), not at module load.
 *
 * Before the settings database is open there is no persisted preference to
 * read, and asking `AppearanceManager.loadSettings()` then would cache the
 * defaults and hide the stored settings for the rest of the run — so the
 * default is returned without touching the manager until the repository is
 * initialized.
 */
export function currentDesktopLanguage(): SupportedLanguage {
  if (!SecureSettingsRepository.isInitialized()) {
    return DEFAULT_LANGUAGE;
  }
  return normalizeLanguage(AppearanceManager.loadSettings().language);
}

/**
 * Subscribes to the persisted language preference through `AppearanceManager`.
 * `onChange` runs only when the normalized language actually changes, so
 * listeners can rebuild native UI (menus, tray) in hot. Returns the
 * unsubscribe function. Subscribe once the settings database is open (after
 * `AppearanceManager.initialize()`), so the initial language is the persisted
 * one rather than the pre-database default.
 */
export function watchDesktopLanguage(onChange: (language: SupportedLanguage) => void): () => void {
  let current = currentDesktopLanguage();
  return AppearanceManager.onChange((settings) => {
    const next = normalizeLanguage(settings.language);
    if (next === current) return;
    current = next;
    onChange(next);
  });
}
