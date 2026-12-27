import { useState, useEffect } from "react";
import { DictationSetupChecklist } from "./DictationSetupChecklist";
import {
  NOTIFICATION_SOUND_NAMES,
  type CompletionNotificationMode,
  type NotificationSound,
  TraySettings as TraySettingsType,
} from "../../shared/types";
import { useTranslation } from "../i18n/useTranslation";

interface TraySettingsProps {
  onStatusChange?: (enabled: boolean) => void;
}

function detectPlatform(): string {
  if (window.electronAPI?.getPlatform) {
    return window.electronAPI.getPlatform();
  }
  if (typeof navigator === "undefined") {
    return "unknown";
  }
  const platform = navigator.platform.toLowerCase();
  if (platform.includes("win")) return "win32";
  if (platform.includes("mac")) return "darwin";
  return "linux";
}

export function TraySettings({ onStatusChange }: TraySettingsProps) {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<TraySettingsType | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [platform, setPlatform] = useState<string>(() => detectPlatform());
  const isMacOS = platform === "darwin";
  const supportsTraySettings = platform === "darwin" || platform === "win32";

  const COMPLETION_MODE_LABELS: Array<[CompletionNotificationMode, string]> = [
    ["never", t("settings.system.tray.completionNever")],
    ["unfocused", t("settings.system.tray.completionUnfocused")],
    ["always", t("settings.system.tray.completionAlways")],
  ];

  useEffect(() => {
    const detectedPlatform = detectPlatform();
    setPlatform(detectedPlatform);
    if (detectedPlatform === "darwin" || detectedPlatform === "win32") {
      void loadSettings();
    } else {
      setLoading(false);
    }
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);
      const traySettings = await window.electronAPI.getTraySettings();
      setSettings(traySettings);
      onStatusChange?.(traySettings.enabled);
    } catch {
      setSettings(null);
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async (patch: Partial<TraySettingsType>) => {
    try {
      setSaving(true);
      const result = await window.electronAPI.saveTraySettings(patch);
      if (result.settings) {
        setSettings(result.settings);
        onStatusChange?.(result.settings.enabled);
      }
    } catch {
      await loadSettings();
    } finally {
      setSaving(false);
    }
  };

  const trayHeading = isMacOS
    ? t("settings.system.tray.menuBar")
    : t("settings.system.tray.systemTray");
  const trayLabel = isMacOS
    ? t("settings.system.tray.menuBarLower")
    : t("settings.system.tray.systemTrayLower");
  const trayIconOn = settings?.enabled ?? false;
  const alertsOn = settings?.showNotifications ?? true;

  if (!supportsTraySettings) {
    return (
      <div className="tray-settings" lang={language}>
        <div className="settings-section">
          <h3>{t("settings.system.tray.tray")}</h3>
          <div className="settings-warning">{t("settings.system.tray.notAvailable")}</div>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="settings-loading" lang={language}>
        {t("settings.system.tray.loadingSettings", { trayLabel })}
      </div>
    );
  }

  return (
    <div className="tray-settings" lang={language}>
      <div className="settings-section">
        <h3>{trayHeading}</h3>
        <p className="settings-description">
          {isMacOS
            ? t("settings.system.tray.descriptionMac")
            : t("settings.system.tray.descriptionOther")}
        </p>

        <div className="tray-settings-options">
          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {isMacOS
                    ? t("settings.system.tray.showMenuBarIcon")
                    : t("settings.system.tray.showSystemTrayIcon")}
                </span>
                <p className="tray-settings-option-desc">
                  {isMacOS
                    ? t("settings.system.tray.showIconDescMac")
                    : t("settings.system.tray.showIconDescOther")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={trayIconOn}
                  onChange={(e) => void handleSave({ enabled: e.target.checked })}
                  disabled={saving}
                  aria-label={
                    isMacOS
                      ? t("settings.system.tray.showMenuBarIcon")
                      : t("settings.system.tray.showSystemTrayIcon")
                  }
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          {isMacOS && (
            <div className="settings-form-group tray-settings-option">
              <div className="tray-settings-option-inner">
                <div className="tray-settings-option-text">
                  <span className="tray-settings-option-title">
                    {t("settings.system.tray.showDockIcon")}
                  </span>
                  <p className="tray-settings-option-desc">
                    {trayIconOn
                      ? t("settings.system.tray.showDockIconDescOn")
                      : t("settings.system.tray.showDockIconDescOff")}
                  </p>
                </div>
                <label className="settings-toggle tray-settings-toggle">
                  <input
                    type="checkbox"
                    checked={trayIconOn ? (settings?.showDockIcon ?? true) : true}
                    onChange={(e) => void handleSave({ showDockIcon: e.target.checked })}
                    disabled={saving || !trayIconOn}
                    aria-label={t("settings.system.tray.showDockIcon")}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
            </div>
          )}

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.startMinimized")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.startMinimizedDesc", { trayLabel })}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={settings?.startMinimized ?? false}
                  onChange={(e) => void handleSave({ startMinimized: e.target.checked })}
                  disabled={saving}
                  aria-label={t("settings.system.tray.startMinimizedAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.closeToTray")}
                </span>
                <p className="tray-settings-option-desc">
                  {isMacOS || trayIconOn
                    ? t("settings.system.tray.closeToTrayDescOn")
                    : t("settings.system.tray.closeToTrayDescOff")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={isMacOS || trayIconOn ? (settings?.closeToTray ?? true) : false}
                  onChange={(e) => void handleSave({ closeToTray: e.target.checked })}
                  disabled={saving || (!isMacOS && !trayIconOn)}
                  aria-label={t("settings.system.tray.closeToTrayAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          {isMacOS && (
            <div className="settings-form-group tray-settings-option">
              <div className="tray-settings-option-inner">
                <div className="tray-settings-option-text">
                  <span className="tray-settings-option-title">
                    {t("settings.system.tray.windowCaptureShortcut")}
                  </span>
                  <p className="tray-settings-option-desc">
                    {t("settings.system.tray.windowCaptureShortcutDesc")}
                  </p>
                </div>
                <label className="settings-toggle tray-settings-toggle">
                  <input
                    type="checkbox"
                    checked={settings?.windowCaptureShortcut ?? true}
                    onChange={(e) => void handleSave({ windowCaptureShortcut: e.target.checked })}
                    disabled={saving}
                    aria-label={t("settings.system.tray.windowCaptureShortcutAria")}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
            </div>
          )}

          {isMacOS && (
            <div className="settings-form-group tray-settings-option">
              <div className="tray-settings-option-inner">
                <div className="tray-settings-option-text">
                  <span className="tray-settings-option-title">
                    {t("settings.system.tray.dictationShortcut")}
                  </span>
                  <p className="tray-settings-option-desc">
                    {t("settings.system.tray.dictationShortcutDesc")}
                  </p>
                </div>
                <label className="settings-toggle tray-settings-toggle">
                  <input
                    type="checkbox"
                    checked={settings?.dictationShortcut ?? false}
                    onChange={(e) => void handleSave({ dictationShortcut: e.target.checked })}
                    disabled={saving}
                    aria-label={t("settings.system.tray.dictationShortcutAria")}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              {settings?.dictationShortcut && <DictationSetupChecklist enabled />}
            </div>
          )}

          {isMacOS && (
            <div className="settings-form-group tray-settings-option">
              <div className="tray-settings-option-inner">
                <div className="tray-settings-option-text">
                  <span className="tray-settings-option-title">
                    {t("settings.system.tray.voiceTaskShortcut")}
                  </span>
                  <p className="tray-settings-option-desc">
                    {t("settings.system.tray.voiceTaskShortcutDesc")}
                  </p>
                </div>
                <label className="settings-toggle tray-settings-toggle">
                  <input
                    type="checkbox"
                    checked={settings?.voiceTaskShortcut ?? false}
                    onChange={(e) => void handleSave({ voiceTaskShortcut: e.target.checked })}
                    disabled={saving}
                    aria-label={t("settings.system.tray.voiceTaskShortcutAria")}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
              {settings?.voiceTaskShortcut && <DictationSetupChecklist enabled kind="voice_task" />}
            </div>
          )}

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.confirmQuit")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.confirmQuitDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={settings?.confirmQuitWhileRunning ?? true}
                  onChange={(e) => void handleSave({ confirmQuitWhileRunning: e.target.checked })}
                  disabled={saving}
                  aria-label={t("settings.system.tray.confirmQuitAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.preventSleep")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.preventSleepDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={settings?.preventSleepWhileRunning ?? true}
                  onChange={(e) => void handleSave({ preventSleepWhileRunning: e.target.checked })}
                  disabled={saving}
                  aria-label={t("settings.system.tray.preventSleepAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.bannerNotifications")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.bannerNotificationsDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={settings?.showNotifications ?? true}
                  onChange={(e) => void handleSave({ showNotifications: e.target.checked })}
                  disabled={saving}
                  aria-label={t("settings.system.tray.bannerNotificationsAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.whenTaskFinishes")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.whenTaskFinishesDesc")}
                </p>
              </div>
              <select
                className="settings-select tray-settings-select"
                value={settings?.completionNotifications ?? "unfocused"}
                onChange={(e) =>
                  void handleSave({
                    completionNotifications: e.target.value as CompletionNotificationMode,
                  })
                }
                disabled={saving || !alertsOn}
                aria-label={t("settings.system.tray.whenTaskFinishesAria")}
              >
                {COMPLETION_MODE_LABELS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.approvalAlerts")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.approvalAlertsDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={alertsOn && (settings?.showApprovalNotifications ?? true)}
                  onChange={(e) => void handleSave({ showApprovalNotifications: e.target.checked })}
                  disabled={saving || !alertsOn}
                  aria-label={t("settings.system.tray.approvalAlertsAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.questionAlerts")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.questionAlertsDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={alertsOn && (settings?.showQuestionNotifications ?? true)}
                  onChange={(e) => void handleSave({ showQuestionNotifications: e.target.checked })}
                  disabled={saving || !alertsOn}
                  aria-label={t("settings.system.tray.questionAlertsAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.alertSound")}
                </span>
                <p className="tray-settings-option-desc">
                  {isMacOS
                    ? t("settings.system.tray.alertSoundDescMac")
                    : t("settings.system.tray.alertSoundDescOther")}
                </p>
              </div>
              <select
                className="settings-select tray-settings-select"
                value={settings?.notificationSound ?? "default"}
                onChange={(e) =>
                  void handleSave({ notificationSound: e.target.value as NotificationSound })
                }
                disabled={saving || !alertsOn}
                aria-label={t("settings.system.tray.alertSoundAria")}
              >
                <option value="default">{t("settings.system.tray.systemDefault")}</option>
                <option value="none">{t("settings.system.tray.none")}</option>
                {isMacOS &&
                  NOTIFICATION_SOUND_NAMES.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="settings-form-group tray-settings-option">
            <div className="tray-settings-option-inner">
              <div className="tray-settings-option-text">
                <span className="tray-settings-option-title">
                  {t("settings.system.tray.approvalSavedNotifications")}
                </span>
                <p className="tray-settings-option-desc">
                  {t("settings.system.tray.approvalSavedNotificationsDesc")}
                </p>
              </div>
              <label className="settings-toggle tray-settings-toggle">
                <input
                  type="checkbox"
                  checked={settings?.showApprovalSavedNotifications ?? false}
                  onChange={(e) =>
                    void handleSave({ showApprovalSavedNotifications: e.target.checked })
                  }
                  disabled={saving}
                  aria-label={t("settings.system.tray.approvalSavedNotificationsAria")}
                />
                <span className="toggle-slider" />
              </label>
            </div>
          </div>
        </div>
      </div>

      <div className="settings-section tray-settings-features">
        <h4>{t("settings.system.tray.featuresHeading", { trayHeading })}</h4>
        <div className="settings-callout info">
          <ul style={{ margin: "8px 0 0 0", paddingLeft: "20px" }}>
            <li>
              <strong>{t("settings.system.tray.featuresOpenMenu")}</strong>{" "}
              {t("settings.system.tray.featuresOpenMenuDesc", { trayLabel })}
            </li>
            <li>
              <strong>{t("settings.system.tray.featuresShowHide")}</strong>{" "}
              {t("settings.system.tray.featuresShowHideDesc")}
            </li>
          </ul>
        </div>
      </div>
    </div>
  );
}
