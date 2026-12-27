import { useCallback, useEffect, useState } from "react";
import type { AlwaysAllowedComputerUseApp } from "../../shared/computer-use-contract";
import { translate } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";

/**
 * The apps computer use controls without asking in sessions the user started. Apps are added
 * from an approval ("Always allow"); here they can only be removed.
 */
export function AlwaysAllowedAppsList({ disabled = false }: { disabled?: boolean }) {
  const { t, language } = useTranslation();
  const [apps, setApps] = useState<AlwaysAllowedComputerUseApp[] | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Not offered where computer use is not (the app served in a browser).
    if (typeof window.electronAPI?.listAlwaysAllowedApps !== "function") {
      setApps([]);
      return;
    }
    try {
      const list = await window.electronAPI.listAlwaysAllowedApps();
      setApps(Array.isArray(list) ? list : []);
    } catch {
      setApps([]);
      setError(translate(language, "settings.ai.builtinTools.alwaysAllowed.loadError"));
    }
  }, [language]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (bundleId: string) => {
    setRemoving(bundleId);
    setError(null);
    try {
      setApps(await window.electronAPI.removeAlwaysAllowedApp(bundleId));
    } catch {
      setError(translate(language, "settings.ai.builtinTools.alwaysAllowed.removeError"));
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div
      className="builtin-tool-allowed-apps"
      aria-label={t("settings.ai.builtinTools.alwaysAllowed.title")}
      lang={language}
    >
      <div className="builtin-tool-advanced-text">
        <div className="builtin-tool-advanced-label">
          {t("settings.ai.builtinTools.alwaysAllowed.title")}
        </div>
        <div className="builtin-tool-advanced-hint">
          {t("settings.ai.builtinTools.alwaysAllowed.description")}
        </div>
      </div>
      {apps === null ? null : apps.length === 0 ? (
        <div className="builtin-tool-allowed-apps-empty">
          {t("settings.ai.builtinTools.alwaysAllowed.empty")}
        </div>
      ) : (
        <ul className="builtin-tool-allowed-apps-list">
          {apps.map((app) => (
            <li key={app.bundleId} className="builtin-tool-allowed-app">
              <span className="builtin-tool-allowed-app-text">
                <span className="builtin-tool-allowed-app-name">{app.name}</span>
                <span className="builtin-tool-allowed-app-id">{app.bundleId}</span>
              </span>
              <button
                type="button"
                className="builtin-tool-allowed-app-remove"
                onClick={() => void remove(app.bundleId)}
                disabled={disabled || removing !== null}
                aria-label={t("settings.ai.builtinTools.alwaysAllowed.removeAria", {
                  name: app.name,
                })}
              >
                {removing === app.bundleId
                  ? t("settings.ai.builtinTools.alwaysAllowed.removing")
                  : t("settings.ai.builtinTools.alwaysAllowed.remove")}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="builtin-tool-allowed-apps-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
