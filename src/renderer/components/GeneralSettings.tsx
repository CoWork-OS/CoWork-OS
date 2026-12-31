import type { CommandOutputStyle, RunningSendMode } from "../../shared/types";
import { useComposerPredictionsEnabled } from "../hooks/useComposerPredictions";
import {
  LANGUAGE_NAMES,
  SUPPORTED_LANGUAGES,
  changeLanguage,
  useLanguage,
  useText,
  type SupportedLanguage,
} from "../i18n";
import { general } from "../i18n/en/general";
import { chooseCodeEditor, useCodeEditors } from "../state/code-editor-store";
import { SettingsRow, SettingsSwitch } from "./memory/SettingsRow";
import { TodayPrepSetting } from "./TodayPrepSetting";
import { TraySettings } from "./TraySettings";
import "./memory-hub-settings.css";

export interface GeneralSettingsProps {
  commandOutputStyle: CommandOutputStyle;
  onCommandOutputStyleChange: (style: CommandOutputStyle) => void;
  devRunLoggingEnabled: boolean;
  onDevRunLoggingEnabledChange: (enabled: boolean) => void;
  homeResearchVaultEnabled: boolean;
  homeNextActionsEnabled: boolean;
  onHomeResearchVaultEnabledChange: (enabled: boolean) => void;
  onHomeNextActionsEnabledChange: (enabled: boolean) => void;
  todayFeedEnabled: boolean;
  onTodayFeedEnabledChange: (enabled: boolean) => void;
  costReceiptEnabled: boolean;
  onCostReceiptEnabledChange: (enabled: boolean) => void;
  subAgentStatsEnabled: boolean;
  onSubAgentStatsEnabledChange: (enabled: boolean) => void;
  autoOpenTurnOutput: boolean;
  onAutoOpenTurnOutputChange: (enabled: boolean) => void;
  runningSendMode: RunningSendMode;
  onRunningSendModeChange: (mode: RunningSendMode) => void;
  onShowOnboarding?: () => void;
  onboardingCompletedAt?: string;
}

function completedDate(isoString: string | undefined, locale: string): string | null {
  const date = isoString ? new Date(isoString) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" });
}

export function GeneralSettings(props: GeneralSettingsProps) {
  const t = useText(general);
  const language = useLanguage();
  const [predictionsEnabled, setPredictionsEnabled] = useComposerPredictionsEnabled();
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const isBrowserHost = window.coworkBrowserHost === true;
  const { editors, chosen, current: editor } = useCodeEditors();
  const setupDate = completedDate(props.onboardingCompletedAt, t.locale);

  return (
    <div className="general-settings">
      <section className="settings-group">
        <h3>{t("messages")}</h3>
        <SettingsRow
          label={t("runningSend")}
          hint={t("runningSendHint", { shortcut: isMac ? "⌘Enter" : "Ctrl+Enter" })}
        >
          <select
            className="settings-select"
            aria-label={t("runningSend")}
            value={props.runningSendMode}
            onChange={(event) =>
              props.onRunningSendModeChange(event.target.value as RunningSendMode)
            }
          >
            <option value="steer">{t("runningSendSteer")}</option>
            <option value="queue">{t("runningSendQueue")}</option>
          </select>
        </SettingsRow>
        <SettingsRow
          label={t("predictions")}
          hint={<span id="composer-predictions-description">{t("predictionsHint")}</span>}
        >
          <SettingsSwitch
            label={t("predictions")}
            checked={predictionsEnabled}
            onChange={setPredictionsEnabled}
          />
        </SettingsRow>
        {SUPPORTED_LANGUAGES.length > 1 && (
          <SettingsRow label={t("language")}>
            <select
              className="settings-select"
              aria-label={t("language")}
              value={language}
              onChange={(event) => void changeLanguage(event.target.value as SupportedLanguage)}
            >
              {SUPPORTED_LANGUAGES.map((option) => (
                <option key={option} value={option}>
                  {LANGUAGE_NAMES[option]}
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
      </section>

      <section className="settings-group">
        <h3>{t("sessions")}</h3>
        <SettingsRow label={t("commandOutput")} hint={t("commandOutputHint")}>
          <select
            className="settings-select"
            aria-label={t("commandOutput")}
            value={props.commandOutputStyle}
            onChange={(event) =>
              props.onCommandOutputStyleChange(event.target.value as CommandOutputStyle)
            }
          >
            <option value="terminal">{t("commandOutputTerminal")}</option>
            <option value="minimal">{t("commandOutputMinimal")}</option>
          </select>
        </SettingsRow>
        {!isBrowserHost && (
          <SettingsRow
            label={t("codeEditor")}
            hint={editors.length > 0 ? t("codeEditorHint") : t("codeEditorNone")}
          >
            <select
              className="settings-select"
              aria-label={t("codeEditor")}
              value={chosen ?? ""}
              disabled={editors.length === 0}
              onChange={(event) => void chooseCodeEditor(event.target.value || null)}
            >
              <option value="">
                {!chosen && editor
                  ? t(isMac ? "codeEditorLastUsedNow" : "codeEditorAutomaticNow", {
                      editor: editor.name,
                    })
                  : t(isMac ? "codeEditorLastUsed" : "codeEditorAutomatic")}
              </option>
              {editors.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
        <SettingsRow label={t("openNewFiles")} hint={t("openNewFilesHint")}>
          <SettingsSwitch
            label={t("openNewFiles")}
            checked={props.autoOpenTurnOutput}
            onChange={props.onAutoOpenTurnOutputChange}
          />
        </SettingsRow>
        <SettingsRow label={t("costReceipt")} hint={t("costReceiptHint")}>
          <SettingsSwitch
            label={t("costReceipt")}
            checked={props.costReceiptEnabled}
            onChange={props.onCostReceiptEnabledChange}
          />
        </SettingsRow>
        <SettingsRow label={t("subAgentStats")} hint={t("subAgentStatsHint")}>
          <SettingsSwitch
            label={t("subAgentStats")}
            checked={props.subAgentStatsEnabled}
            onChange={props.onSubAgentStatsEnabledChange}
          />
        </SettingsRow>
      </section>

      <section className="settings-group">
        <h3>{t("home")}</h3>
        <SettingsRow label={t("todayFeed")} hint={t("todayFeedHint")}>
          <SettingsSwitch
            label={t("todayFeed")}
            checked={props.todayFeedEnabled}
            onChange={props.onTodayFeedEnabledChange}
          />
        </SettingsRow>
        <TodayPrepSetting disabled={!props.todayFeedEnabled} />
        <SettingsRow label={t("researchVault")} hint={t("homeWidgetHint")}>
          <SettingsSwitch
            label={t("researchVault")}
            checked={props.homeResearchVaultEnabled}
            onChange={props.onHomeResearchVaultEnabledChange}
          />
        </SettingsRow>
        <SettingsRow label={t("nextActions")} hint={t("homeWidgetHint")}>
          <SettingsSwitch
            label={t("nextActions")}
            checked={props.homeNextActionsEnabled}
            onChange={props.onHomeNextActionsEnabledChange}
          />
        </SettingsRow>
      </section>

      {!isBrowserHost && (
        <section className="settings-group">
          <h3>{t("appWindow")}</h3>
          <TraySettings section="app" />
        </section>
      )}

      <section className="settings-group">
        <h3>{t("setupAndSupport")}</h3>
        <SettingsRow
          label={t("setup")}
          hint={setupDate ? t("setupHintCompleted", { date: setupDate }) : t("setupHint")}
        >
          <button type="button" className="button-secondary" onClick={props.onShowOnboarding}>
            {t("setupOpen")}
          </button>
        </SettingsRow>
        <SettingsRow
          label={t("developerLogging")}
          hint={
            isBrowserHost
              ? t("developerLoggingHintBrowser")
              : t("developerLoggingHint", {
                  command: <code>npm run dev</code>,
                  folder: <code>logs/</code>,
                })
          }
        >
          <SettingsSwitch
            label={t("developerLogging")}
            checked={props.devRunLoggingEnabled}
            disabled={isBrowserHost}
            onChange={props.onDevRunLoggingEnabledChange}
          />
        </SettingsRow>
      </section>
    </div>
  );
}
