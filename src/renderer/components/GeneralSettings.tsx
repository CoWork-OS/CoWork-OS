import type { CommandOutputStyle, RunningSendMode } from "../../shared/types";
import { useComposerPredictionsEnabled } from "../hooks/useComposerPredictions";
import {
  LANGUAGE_NAMES,
  SUPPORTED_LANGUAGES,
  changeLanguage,
  type SupportedLanguage,
} from "../i18n";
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

function completedDate(isoString?: string): string | null {
  const date = isoString ? new Date(isoString) : null;
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

export function GeneralSettings(props: GeneralSettingsProps) {
  const [predictionsEnabled, setPredictionsEnabled] = useComposerPredictionsEnabled();
  const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);
  const isBrowserHost = window.coworkBrowserHost === true;
  const { editors, chosen, current: editor } = useCodeEditors();
  const setupDate = completedDate(props.onboardingCompletedAt);

  return (
    <div className="general-settings">
      <section className="settings-group">
        <h3>Messages</h3>
        <SettingsRow
          label="Enter while the agent works"
          hint={`${isMac ? "⌘Enter" : "Ctrl+Enter"} does the other one. You can edit a waiting message until it is sent.`}
        >
          <select
            className="settings-select"
            aria-label="Enter while the agent works"
            value={props.runningSendMode}
            onChange={(event) =>
              props.onRunningSendModeChange(event.target.value as RunningSendMode)
            }
          >
            <option value="steer">Steers it now</option>
            <option value="queue">Sends after this run</option>
          </select>
        </SettingsRow>
        <SettingsRow
          label="Composer predictions"
          hint={
            <span id="composer-predictions-description">
              Suggests your next message; Tab accepts it. Finishing or reopening a conversation can
              send its first prompt and up to 12 recent messages to the session’s provider, or your
              default provider if none is set. Suggestions can cost tokens even when ignored.
            </span>
          }
        >
          <SettingsSwitch
            label="Composer predictions"
            checked={predictionsEnabled}
            onChange={setPredictionsEnabled}
          />
        </SettingsRow>
        {SUPPORTED_LANGUAGES.length > 1 && (
          <SettingsRow label="Language">
            <select
              className="settings-select"
              aria-label="Language"
              defaultValue="en"
              onChange={(event) => void changeLanguage(event.target.value as SupportedLanguage)}
            >
              {SUPPORTED_LANGUAGES.map((language) => (
                <option key={language} value={language}>
                  {LANGUAGE_NAMES[language]}
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
      </section>

      <section className="settings-group">
        <h3>Sessions</h3>
        <SettingsRow
          label="Command output"
          hint="What opens when you click a command: a full terminal with scrollback, or a compact card."
        >
          <select
            className="settings-select"
            aria-label="Command output"
            value={props.commandOutputStyle}
            onChange={(event) =>
              props.onCommandOutputStyleChange(event.target.value as CommandOutputStyle)
            }
          >
            <option value="terminal">Terminal</option>
            <option value="minimal">Minimal</option>
          </select>
        </SettingsRow>
        {!isBrowserHost && (
          <SettingsRow
            label="Code editor"
            hint={
              editors.length > 0
                ? "Where “Open in …” shows files, sessions and projects."
                : "No code editor found on this computer."
            }
          >
            <select
              className="settings-select"
              aria-label="Code editor"
              value={chosen ?? ""}
              disabled={editors.length === 0}
              onChange={(event) => void chooseCodeEditor(event.target.value || null)}
            >
              <option value="">
                {isMac ? "Last used" : "Automatic"}
                {!chosen && editor ? ` (${editor.name})` : ""}
              </option>
              {editors.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </SettingsRow>
        )}
        <SettingsRow
          label="Open new files when a turn finishes"
          hint="Shows a new document, sheet, deck or page beside the conversation."
        >
          <SettingsSwitch
            label="Open new files when a turn finishes"
            checked={props.autoOpenTurnOutput}
            onChange={props.onAutoOpenTurnOutputChange}
          />
        </SettingsRow>
        <SettingsRow label="Show cost receipt" hint="What a session cost, in the task panel.">
          <SettingsSwitch
            label="Show cost receipt"
            checked={props.costReceiptEnabled}
            onChange={props.onCostReceiptEnabledChange}
          />
        </SettingsRow>
        <SettingsRow
          label="Show sub-agent stats"
          hint="Time and tokens of each sub-agent, in the task panel."
        >
          <SettingsSwitch
            label="Show sub-agent stats"
            checked={props.subAgentStatsEnabled}
            onChange={props.onSubAgentStatsEnabledChange}
          />
        </SettingsRow>
      </section>

      <section className="settings-group">
        <h3>Home</h3>
        <SettingsRow
          label="Fuller Today list"
          hint="Preview, in the Calm style. Shows what was checked and everything that waits, lets you start work from the list and rate suggestions."
        >
          <SettingsSwitch
            label="Fuller Today list"
            checked={props.todayFeedEnabled}
            onChange={props.onTodayFeedEnabledChange}
          />
        </SettingsRow>
        <TodayPrepSetting disabled={!props.todayFeedEnabled} />
        <SettingsRow label="Show research vault" hint="A workspace widget near the message box.">
          <SettingsSwitch
            label="Show research vault"
            checked={props.homeResearchVaultEnabled}
            onChange={props.onHomeResearchVaultEnabledChange}
          />
        </SettingsRow>
        <SettingsRow label="Show next actions" hint="A workspace widget near the message box.">
          <SettingsSwitch
            label="Show next actions"
            checked={props.homeNextActionsEnabled}
            onChange={props.onHomeNextActionsEnabledChange}
          />
        </SettingsRow>
      </section>

      {!isBrowserHost && (
        <section className="settings-group">
          <h3>App window</h3>
          <TraySettings section="app" />
        </section>
      )}

      <section className="settings-group">
        <h3>Setup and support</h3>
        <SettingsRow
          label="Setup wizard"
          hint={`Set up your AI provider and messaging channels again.${setupDate ? ` Completed on ${setupDate}.` : ""}`}
        >
          <button type="button" className="button-secondary" onClick={props.onShowOnboarding}>
            Open setup
          </button>
        </SettingsRow>
        <SettingsRow
          label="Developer logging"
          hint={
            isBrowserHost ? (
              "Change this in the desktop app."
            ) : (
              <>
                <code>npm run dev</code> writes redacted logs to <code>logs/</code> and cleans up
                old ones.
              </>
            )
          }
        >
          <SettingsSwitch
            label="Developer logging"
            checked={props.devRunLoggingEnabled}
            disabled={isBrowserHost}
            onChange={props.onDevRunLoggingEnabledChange}
          />
        </SettingsRow>
      </section>
    </div>
  );
}
