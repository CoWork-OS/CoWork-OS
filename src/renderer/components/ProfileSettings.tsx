import { useEffect, useState } from "react";
import type { AppProfileSummary } from "../../shared/types";
import { translate } from "../i18n/catalog";
import { getLanguage } from "../i18n";
import { useTranslation } from "../i18n/useTranslation";

export function ProfileSettings() {
  const { t, language } = useTranslation();
  const [profiles, setProfiles] = useState<AppProfileSummary[]>([]);
  const [newProfileName, setNewProfileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [importProfileName, setImportProfileName] = useState("");

  const loadProfiles = async () => {
    if (!window.electronAPI?.listProfiles) return;
    try {
      const nextProfiles = await window.electronAPI.listProfiles();
      setProfiles(nextProfiles);
    } catch (loadError: Any) {
      setError(loadError?.message || translate(getLanguage(), "settings.profile.failedToLoad"));
    }
  };

  useEffect(() => {
    void loadProfiles();
  }, []);

  const handleCreate = async () => {
    const trimmed = newProfileName.trim();
    if (!trimmed || !window.electronAPI?.createProfile) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const created = await window.electronAPI.createProfile(trimmed);
      setNewProfileName("");
      setStatus(
        translate(getLanguage(), "settings.profile.createdProfile", {
          label: created.label,
        }),
      );
      await loadProfiles();
    } catch (createError: Any) {
      setError(createError?.message || translate(getLanguage(), "settings.profile.failedToCreate"));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitch = async (profileId: string) => {
    if (!window.electronAPI?.switchProfile) return;
    setBusy(true);
    setError(null);
    setStatus(translate(getLanguage(), "settings.profile.switchingTo", { profileId }));
    try {
      await window.electronAPI.switchProfile(profileId);
    } catch (switchError: Any) {
      setError(switchError?.message || translate(getLanguage(), "settings.profile.failedToSwitch"));
      setStatus(null);
      setBusy(false);
    }
  };

  const handleExport = async (profileId: string) => {
    if (!window.electronAPI?.selectFolder || !window.electronAPI?.exportProfile) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const destinationRoot = await window.electronAPI.selectFolder();
      if (!destinationRoot) {
        setBusy(false);
        return;
      }
      const result = await window.electronAPI.exportProfile(profileId, destinationRoot);
      setStatus(
        translate(getLanguage(), "settings.profile.exportedProfile", {
          label: result.profile.label,
          path: result.bundlePath,
        }),
      );
    } catch (exportError: Any) {
      setError(exportError?.message || translate(getLanguage(), "settings.profile.failedToExport"));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    if (!window.electronAPI?.selectFolder || !window.electronAPI?.importProfile) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const sourcePath = await window.electronAPI.selectFolder();
      if (!sourcePath) {
        setBusy(false);
        return;
      }
      const imported = await window.electronAPI.importProfile(
        sourcePath,
        importProfileName.trim() || undefined,
      );
      setImportProfileName("");
      setStatus(
        translate(getLanguage(), "settings.profile.importedProfile", {
          label: imported.label,
        }),
      );
      await loadProfiles();
    } catch (importError: Any) {
      setError(importError?.message || translate(getLanguage(), "settings.profile.failedToImport"));
    } finally {
      setBusy(false);
    }
  };

  const activeProfile = profiles.find((profile) => profile.isActive) ?? null;

  return (
    <div className="settings-section profile-settings" lang={language}>
      <p className="settings-description">{t("settings.profile.description")}</p>

      <div className="settings-card profile-settings-group">
        <div className="profile-settings-row">
          <div>
            <div className="profile-settings-title">
              {t("settings.profile.activeProfile")}{" "}
              {activeProfile?.label || t("settings.profile.defaultProfile")}
            </div>
            <div className="settings-description profile-settings-path">
              {activeProfile?.userDataDir || t("settings.profile.defaultDataDir")}
            </div>
          </div>
          <span className="settings-badge">
            {activeProfile?.id || t("settings.profile.defaultProfile")}
          </span>
        </div>
      </div>

      <div className="profile-settings-grid">
        {profiles.map((profile) => (
          <div
            key={profile.id}
            className={`settings-card settings-item-card profile-settings-card ${profile.isActive ? "is-selected" : ""}`}
          >
            <div className="profile-settings-row">
              <div>
                <div className="profile-settings-title">{profile.label}</div>
                <div className="settings-description profile-settings-path">
                  {profile.userDataDir}
                </div>
              </div>
              <span className="settings-badge">
                {profile.isDefault ? t("settings.profile.defaultBadge") : profile.id}
              </span>
            </div>
            <div className="profile-settings-actions">
              <button
                type="button"
                className={profile.isActive ? "button-secondary" : "button-primary"}
                onClick={() => void handleSwitch(profile.id)}
                disabled={busy || profile.isActive}
              >
                {profile.isActive
                  ? t("settings.profile.currentProfile")
                  : t("settings.profile.switchProfile")}
              </button>
              <button
                type="button"
                className="button-secondary"
                onClick={() => void handleExport(profile.id)}
                disabled={busy}
              >
                {t("settings.profile.export")}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="settings-card profile-settings-group">
        <div className="profile-settings-title">{t("settings.profile.createHeading")}</div>
        <p className="settings-description">{t("settings.profile.createDescription")}</p>
        <div className="profile-settings-form">
          <input
            type="text"
            className="settings-input"
            value={newProfileName}
            onChange={(event) => setNewProfileName(event.target.value)}
            placeholder={t("settings.profile.newProfilePlaceholder")}
            disabled={busy}
          />
          <button
            type="button"
            className="button-primary"
            onClick={() => void handleCreate()}
            disabled={busy || newProfileName.trim().length === 0}
          >
            {t("settings.profile.create")}
          </button>
        </div>
        {status ? <p className="settings-description profile-settings-status">{status}</p> : null}
        {error ? (
          <p className="settings-description profile-settings-status profile-settings-error">
            {error}
          </p>
        ) : null}
      </div>

      <div className="settings-card profile-settings-group">
        <div className="profile-settings-title">{t("settings.profile.importHeading")}</div>
        <p className="settings-description">{t("settings.profile.importDescription")}</p>
        <div className="profile-settings-form">
          <input
            type="text"
            className="settings-input"
            value={importProfileName}
            onChange={(event) => setImportProfileName(event.target.value)}
            placeholder={t("settings.profile.importPlaceholder")}
            disabled={busy}
          />
          <button
            type="button"
            className="button-secondary"
            onClick={() => void handleImport()}
            disabled={busy}
          >
            {t("settings.profile.import")}
          </button>
        </div>
      </div>
    </div>
  );
}
