import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, CircleAlert } from "lucide-react";
import {
  LIVE_SESSION_LIMITS,
  type LiveModelRef,
  type LiveSessionSettings as LiveSettings,
  type LiveSessionStatus,
} from "../../../shared/live-session";
import type {
  LiveReadinessResult,
  LiveSessionOptions,
  LiveSessionSettingsPatch,
  LiveSessionSettingsResult,
} from "../../../shared/live-session-ipc";
import {
  acceleratorFromKeyEvent,
  checkLiveSessionAccelerator,
  formatLiveSessionAccelerator,
} from "../../../shared/live-session-accelerator";
import type { LLMModelInfo, LLMProviderType } from "../../../shared/types";
import { hasHostMethod } from "../../host/browser-capabilities";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import { MicrophonePicker } from "../MicrophonePicker/MicrophonePicker";
import { useTranslation } from "../../i18n/useTranslation";
import {
  buildLiveReadinessRows,
  liveStatusLine,
  parseNumberInput,
  shortcutProblem,
  speakRepliesHint,
  type LiveSettingsTarget,
} from "./live-session-settings-model";
import "./live-session-settings.css";

/** A CoWork chat model: a connected provider and one of its models. */
function LiveModelPicker({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: LiveModelRef | undefined;
  onChange: (value: LiveModelRef) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [providers, setProviders] = useState<Array<{ type: LLMProviderType; name: string }>>([]);
  const [provider, setProvider] = useState(value?.providerType ?? "");
  const [models, setModels] = useState<{ provider: string; list: LLMModelInfo[] } | null>(null);

  useEffect(() => setProvider(value?.providerType ?? ""), [value?.providerType]);

  useEffect(() => {
    let cancelled = false;
    window.electronAPI
      ?.getLLMConfigStatus?.()
      .then((status) => {
        if (cancelled || !status) return;
        setProviders(
          status.providers
            .filter((entry) => entry.configured)
            .map((entry) => ({ type: entry.type, name: entry.name })),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!provider || models?.provider === provider) return;
    let cancelled = false;
    window.electronAPI
      ?.getProviderModels?.(provider)
      .then((list) => {
        if (!cancelled) setModels({ provider, list: (list || []) as LLMModelInfo[] });
      })
      .catch(() => {
        if (!cancelled) setModels({ provider, list: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [provider, models?.provider]);

  const list = models?.provider === provider ? models.list : [];
  const savedKey = value?.providerType === provider ? value.modelKey : "";
  const options =
    savedKey && !list.some((model) => model.key === savedKey)
      ? [{ key: savedKey, displayName: savedKey }, ...list]
      : list;
  const knownProvider = providers.some((entry) => entry.type === provider);

  return (
    <div className="live-session-model-picker">
      <select
        className="settings-select"
        aria-label={t("settings.voice.liveSession.providerAria", { label })}
        value={provider}
        disabled={disabled}
        onChange={(event) => setProvider(event.target.value)}
      >
        <option value="" disabled>
          {t("settings.voice.liveSession.chooseProvider")}
        </option>
        {providers.map((entry) => (
          <option key={entry.type} value={entry.type}>
            {entry.name}
          </option>
        ))}
        {provider && !knownProvider && (
          <option value={provider}>
            {t("settings.voice.liveSession.notConnected", { provider })}
          </option>
        )}
      </select>
      {provider && (
        <select
          className="settings-select"
          aria-label={t("settings.voice.liveSession.modelAria", { label })}
          value={savedKey}
          disabled={disabled}
          onChange={(event) => onChange({ providerType: provider, modelKey: event.target.value })}
        >
          <option value="" disabled>
            {models?.provider === provider
              ? t("settings.voice.liveSession.chooseModel")
              : t("settings.voice.liveSession.loadingModels")}
          </option>
          {options.map((model) => (
            <option key={model.key} value={model.key}>
              {model.displayName || model.key}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

/**
 * A text field saved when it loses focus or on Return; Escape puts the saved value back. It
 * shows the saved value again after every save, so a clamped number shows what was kept.
 */
function CommitField({
  id,
  value,
  revision,
  placeholder,
  disabled,
  inputMode,
  onCommit,
}: {
  id: string;
  value: string;
  revision: number;
  placeholder?: string;
  disabled?: boolean;
  inputMode?: "decimal" | "numeric" | "text";
  /** Return false to refuse the text and show the saved value again. */
  onCommit: (text: string) => boolean | void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value, revision]);
  const commit = () => {
    if (text.trim() === value) return;
    if (onCommit(text.trim()) === false) setText(value);
  };
  return (
    <input
      id={id}
      className="settings-input"
      value={text}
      placeholder={placeholder}
      disabled={disabled}
      inputMode={inputMode}
      spellCheck={false}
      autoComplete="off"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape") setText(value);
      }}
    />
  );
}

function openSettingsPane(target: LiveSettingsTarget): void {
  const api = window.electronAPI;
  if (target === "screenRecording") void api.openComputerUseScreenRecordingSettings();
  else void api.openSystemSettings(target);
}

/**
 * Settings > Voice > Live session: talk to CoWork while it works in the app in front. Off
 * until turned on; the shortcut starts and ends a session, and the pill on screen shows it.
 */
export function LiveSessionSettings() {
  const { t, language } = useTranslation();
  const available = hasHostMethod("getLiveSessionSettings");
  const [result, setResult] = useState<LiveSessionSettingsResult | null>(null);
  const [options, setOptions] = useState<LiveSessionOptions | null>(null);
  const [readiness, setReadiness] = useState<LiveReadinessResult | null>(null);
  const [status, setStatus] = useState<LiveSessionStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [recording, setRecording] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const [keyText, setKeyText] = useState("");
  const [revision, setRevision] = useState(0);
  const mounted = useRef(true);

  const refreshReadiness = useCallback(async () => {
    try {
      const next = await window.electronAPI.getLiveSessionReadiness();
      if (mounted.current) setReadiness(next);
    } catch (err) {
      if (mounted.current) setReadiness({ available: false, reason: ipcErrorMessage(err) });
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    if (!available) return;
    const api = window.electronAPI;
    void api
      .getLiveSessionSettings()
      .then((next) => mounted.current && setResult(next))
      .catch((err: unknown) => mounted.current && setError(ipcErrorMessage(err)));
    void api
      .getLiveSessionOptions()
      .then((next) => mounted.current && setOptions(next))
      .catch(() => {});
    void api
      .getLiveSessionStatus()
      .then((next) => mounted.current && setStatus(next))
      .catch(() => {});
    void refreshReadiness();
    const unsubscribe = api.onLiveSessionStatusChanged((next) => setStatus(next));
    // Permissions change in System Settings: check again when the window comes back.
    const onFocus = () => void refreshReadiness();
    window.addEventListener("focus", onFocus);
    return () => {
      mounted.current = false;
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [available, refreshReadiness]);

  const apply = useCallback(
    async (run: () => Promise<LiveSessionSettingsResult>) => {
      setSaving(true);
      setError(null);
      try {
        const next = await run();
        if (!mounted.current) return;
        setResult(next);
        void refreshReadiness();
      } catch (err) {
        if (mounted.current) setError(ipcErrorMessage(err));
      } finally {
        if (mounted.current) setRevision((value) => value + 1);
        if (mounted.current) setSaving(false);
      }
    },
    [refreshReadiness],
  );

  const save = useCallback(
    (patch: LiveSessionSettingsPatch) =>
      apply(() => window.electronAPI.saveLiveSessionSettings(patch)),
    [apply],
  );

  if (!available || !result) {
    return error ? (
      <div className="settings-section">
        <h3>{t("settings.voice.liveSession.heading")}</h3>
        <p className="settings-hint warning">{error}</p>
      </div>
    ) : null;
  }

  const settings: LiveSettings = result.view.settings;
  const realtimeOption = options?.realtime.find((entry) => entry.id === settings.realtime.provider);
  const deciderOption = options?.deciders.find((entry) => entry.id === settings.decider.id);
  const statusLine = liveStatusLine(status, language);
  const shortcutIssue = shortcutError ?? shortcutProblem(result.shortcut, language);
  const platformSupported = options?.platformSupported ?? true;
  const limits = LIVE_SESSION_LIMITS;
  const limitsHint = t("settings.voice.liveSession.limitsHint", {
    sessionMin: limits.sessionCapUsd.min.toFixed(2),
    sessionMax: String(limits.sessionCapUsd.max),
    minutesMin: String(limits.sessionMinutesCap.min),
    minutesMax: String(limits.sessionMinutesCap.max),
    idleMin: String(limits.idleTimeoutSec.min),
    idleMax: String(limits.idleTimeoutSec.max),
  });

  const setNumber = (
    key: "idleTimeoutSec" | "sessionCapUsd" | "sessionMinutesCap" | "lifetimeCapUsd" | "liveIdleMs",
    text: string,
  ): boolean => {
    const value = parseNumberInput(text);
    if (value === null) return false;
    void save({ [key]: value });
    return true;
  };

  const onShortcutKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!recording) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape" && !event.ctrlKey && !event.altKey && !event.metaKey) {
      setRecording(false);
      setShortcutError(null);
      return;
    }
    const accelerator = acceleratorFromKeyEvent(event);
    if (!accelerator) return;
    const check = checkLiveSessionAccelerator(accelerator);
    setRecording(false);
    if (!check.ok) {
      setShortcutError(check.reason);
      return;
    }
    setShortcutError(null);
    void save({ shortcut: check.accelerator });
  };

  const decider = settings.decider;
  const deciderTakesModel =
    decider.id === "openai-decisions" || decider.id === "typesafe-jev" || decider.id === "gemini";
  const deciderDefault =
    decider.id === "typesafe-jev"
      ? deciderOption?.defaultModelByRoute?.[decider.jevRoute ?? "typesafe"]
      : deciderOption?.defaultModel;

  return (
    <div className="settings-section live-session-settings">
      <div className="settings-header-row">
        <div>
          <h3>{t("settings.voice.liveSession.heading")}</h3>
          <p className="settings-description">{t("settings.voice.liveSession.description")}</p>
        </div>
        <label className="toggle-switch">
          <input
            type="checkbox"
            aria-label={t("settings.voice.liveSession.ariaLabel")}
            checked={settings.enabled}
            disabled={saving || !platformSupported}
            onChange={(event) => void save({ enabled: event.target.checked })}
          />
          <span className="toggle-slider" />
        </label>
      </div>

      {!platformSupported && (
        <p className="settings-hint">{t("settings.voice.liveSession.needsMacOS")}</p>
      )}
      {error && <p className="settings-hint warning">{error}</p>}

      {statusLine && (
        <div className="live-session-status" role="status">
          <span className="live-session-status-dot" aria-hidden="true" />
          <span className="live-session-status-text">{statusLine}</span>
          <button
            type="button"
            className="button-secondary"
            onClick={() =>
              void window.electronAPI
                .stopLiveSession()
                .then((next) => {
                  setStatus(next.status);
                  if (!next.ok && next.error) setError(next.error);
                })
                .catch((err: unknown) => setError(ipcErrorMessage(err)))
            }
          >
            {t("settings.voice.liveSession.stop")}
          </button>
        </div>
      )}

      {settings.enabled && (
        <div className="live-session-body">
          <div className="settings-field">
            <label htmlFor="live-session-shortcut">
              {t("settings.voice.liveSession.shortcutLabel")}
            </label>
            <div className="live-session-row">
              <button
                id="live-session-shortcut"
                type="button"
                className={`live-session-shortcut${recording ? " is-recording" : ""}`}
                disabled={saving}
                onClick={() => {
                  setShortcutError(null);
                  setRecording((value) => !value);
                }}
                onKeyDown={onShortcutKey}
                onBlur={() => setRecording(false)}
                aria-describedby="live-session-shortcut-hint"
              >
                {recording
                  ? t("settings.voice.liveSession.pressNewShortcut")
                  : formatLiveSessionAccelerator(settings.shortcut)}
              </button>
            </div>
            <p className="settings-hint" id="live-session-shortcut-hint">
              {recording
                ? t("settings.voice.liveSession.shortcutRecordingHint")
                : t("settings.voice.liveSession.shortcutIdleHint")}
            </p>
            {shortcutIssue && <p className="settings-hint warning">{shortcutIssue}</p>}
          </div>

          <div className="settings-field">
            <label htmlFor="live-session-realtime">
              {t("settings.voice.liveSession.voiceModelLabel")}
            </label>
            <select
              id="live-session-realtime"
              className="settings-select"
              value={settings.realtime.provider}
              disabled={saving || !options}
              onChange={(event) =>
                void save({
                  realtime: {
                    provider: event.target.value as LiveSettings["realtime"]["provider"],
                  },
                })
              }
            >
              {(options?.realtime ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            {realtimeOption && <p className="settings-hint">{realtimeOption.sends}</p>}
          </div>

          {settings.realtime.provider === "voice-pipeline" ? (
            <div className="settings-field">
              <span className="live-session-field-label">
                {t("settings.voice.liveSession.pipelineModelLabel")}
              </span>
              <LiveModelPicker
                label={t("settings.voice.liveSession.pipelineModelAria")}
                value={settings.realtime.pipelineModel}
                disabled={saving}
                onChange={(pipelineModel) =>
                  void save({ realtime: { ...settings.realtime, pipelineModel } })
                }
              />
              <p className="settings-hint">
                {t("settings.voice.liveSession.pipelineProviderHint")}
              </p>
            </div>
          ) : (
            <div className="live-session-grid">
              <div className="settings-field">
                <label htmlFor="live-session-model">
                  {t("settings.voice.liveSession.modelLabel")}
                </label>
                <CommitField
                  id="live-session-model"
                  value={settings.realtime.model ?? ""}
                  placeholder={
                    realtimeOption?.defaultModel ||
                    t("settings.voice.liveSession.defaultPlaceholder")
                  }
                  revision={revision}
                  disabled={saving}
                  onCommit={(model) => void save({ realtime: { ...settings.realtime, model } })}
                />
              </div>
              <div className="settings-field">
                <label htmlFor="live-session-voice">
                  {t("settings.voice.liveSession.voiceLabel")}
                </label>
                <CommitField
                  id="live-session-voice"
                  value={settings.realtime.voice ?? ""}
                  placeholder={t("settings.voice.liveSession.defaultPlaceholder")}
                  revision={revision}
                  disabled={saving}
                  onCommit={(voice) => void save({ realtime: { ...settings.realtime, voice } })}
                />
              </div>
            </div>
          )}

          <div className="settings-field">
            <label className="settings-checkbox-label">
              <span>
                {t("settings.voice.liveSession.speakReplies")}
                <span className="settings-hint live-session-inline-hint">
                  {speakRepliesHint(settings, language)}
                </span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  aria-label={t("settings.voice.liveSession.speakReplies")}
                  checked={settings.spokenReplies}
                  disabled={saving}
                  onChange={(event) => void save({ spokenReplies: event.target.checked })}
                />
                <span className="toggle-slider" />
              </span>
            </label>
          </div>

          <div className="settings-field">
            <label className="settings-checkbox-label">
              <span>
                {t("settings.voice.liveSession.askMouseLabel")}
                <span className="settings-hint live-session-inline-hint">
                  {t("settings.voice.liveSession.askMouseDescription")}
                </span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  aria-label={t("settings.voice.liveSession.askMouseLabel")}
                  checked={settings.askToUseMouse}
                  disabled={saving}
                  onChange={(event) => void save({ askToUseMouse: event.target.checked })}
                />
                <span className="toggle-slider" />
              </span>
            </label>
          </div>

          <div className="settings-field">
            <label htmlFor="live-session-decider">
              {t("settings.voice.liveSession.quickChecksLabel")}
            </label>
            <select
              id="live-session-decider"
              className="settings-select"
              value={decider.id}
              disabled={saving || !options}
              onChange={(event) =>
                void save({ decider: { id: event.target.value as LiveSettings["decider"]["id"] } })
              }
            >
              {(options?.deciders ?? []).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
            <p className="settings-hint">
              {t("settings.voice.liveSession.quickChecksDescription")}
              {deciderOption ? ` ${deciderOption.sends}` : ""}
            </p>
          </div>

          {decider.id === "typesafe-jev" && (
            <div className="live-session-grid">
              <div className="settings-field">
                <label htmlFor="live-session-jev-route">
                  {t("settings.voice.liveSession.routeLabel")}
                </label>
                <select
                  id="live-session-jev-route"
                  className="settings-select"
                  value={decider.jevRoute ?? "typesafe"}
                  disabled={saving}
                  onChange={(event) =>
                    void save({
                      decider: {
                        id: "typesafe-jev",
                        jevRoute: event.target.value as "typesafe" | "openrouter",
                      },
                    })
                  }
                >
                  <option value="typesafe">TypeSafe</option>
                  <option value="openrouter">OpenRouter</option>
                </select>
              </div>
              {(decider.jevRoute ?? "typesafe") === "typesafe" && (
                <div className="settings-field">
                  <label htmlFor="live-session-typesafe-key">
                    {t("settings.voice.liveSession.typesafeKeyLabel")}
                  </label>
                  <div className="live-session-row">
                    <input
                      id="live-session-typesafe-key"
                      className="settings-input"
                      type="password"
                      value={keyText}
                      placeholder={
                        result.view.hasTypesafeApiKey
                          ? t("settings.voice.liveSession.savedPlaceholder")
                          : t("settings.voice.liveSession.keyOrOpPlaceholder")
                      }
                      autoComplete="off"
                      spellCheck={false}
                      disabled={saving}
                      onChange={(event) => setKeyText(event.target.value)}
                    />
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={saving || !keyText.trim()}
                      onClick={() =>
                        void apply(async () => {
                          const next = await window.electronAPI.setLiveSessionTypesafeKey(
                            keyText.trim(),
                          );
                          setKeyText("");
                          return next;
                        })
                      }
                    >
                      {t("settings.voice.liveSession.save")}
                    </button>
                    {result.view.hasTypesafeApiKey && (
                      <button
                        type="button"
                        className="button-secondary"
                        disabled={saving}
                        onClick={() =>
                          void apply(() => window.electronAPI.clearLiveSessionTypesafeKey())
                        }
                      >
                        {t("settings.voice.liveSession.remove")}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
          {decider.id === "typesafe-jev" && (
            <p className="settings-hint">
              {(decider.jevRoute ?? "typesafe") === "typesafe"
                ? t("settings.voice.liveSession.typesafeKeyHint")
                : t("settings.voice.liveSession.openRouterKeyHint")}
            </p>
          )}

          {deciderTakesModel && (
            <div className="settings-field">
              <label htmlFor="live-session-decider-model">
                {t("settings.voice.liveSession.quickCheckModelLabel")}
              </label>
              <CommitField
                id="live-session-decider-model"
                value={decider.model ?? ""}
                placeholder={deciderDefault || t("settings.voice.liveSession.defaultPlaceholder")}
                revision={revision}
                disabled={saving}
                onCommit={(model) => void save({ decider: { ...decider, model } })}
              />
            </div>
          )}
          {decider.id === "structured" && (
            <div className="settings-field">
              <span className="live-session-field-label">
                {t("settings.voice.liveSession.quickCheckModelLabel")}
              </span>
              <LiveModelPicker
                label={t("settings.voice.liveSession.quickCheckModelLabel")}
                value={decider.structuredModel}
                disabled={saving}
                onChange={(structuredModel) =>
                  void save({ decider: { ...decider, structuredModel } })
                }
              />
            </div>
          )}

          <div className="settings-field">
            <label className="settings-checkbox-label">
              <span>
                {t("settings.voice.liveSession.ignoreSpeechLabel")}
                <span className="settings-hint live-session-inline-hint">
                  {t("settings.voice.liveSession.ignoreSpeechDescription")}
                </span>
              </span>
              <span className="toggle-switch">
                <input
                  type="checkbox"
                  aria-label={t("settings.voice.liveSession.ignoreSpeechLabel")}
                  checked={settings.ignoreSpeechNotForCoWork}
                  disabled={saving}
                  onChange={(event) =>
                    void save({ ignoreSpeechNotForCoWork: event.target.checked })
                  }
                />
                <span className="toggle-slider" />
              </span>
            </label>
          </div>

          <h4>{t("settings.voice.liveSession.limitsHeading")}</h4>
          <div className="live-session-grid">
            <div className="settings-field">
              <label htmlFor="live-session-cap">
                {t("settings.voice.liveSession.spendingPerSession")}
              </label>
              <CommitField
                id="live-session-cap"
                inputMode="decimal"
                value={settings.sessionCapUsd.toFixed(2)}
                revision={revision}
                disabled={saving}
                onCommit={(text) => setNumber("sessionCapUsd", text)}
              />
            </div>
            <div className="settings-field">
              <label htmlFor="live-session-minutes">
                {t("settings.voice.liveSession.minutesPerSession")}
              </label>
              <CommitField
                id="live-session-minutes"
                inputMode="numeric"
                value={String(settings.sessionMinutesCap)}
                revision={revision}
                disabled={saving}
                onCommit={(text) => setNumber("sessionMinutesCap", text)}
              />
            </div>
            <div className="settings-field">
              <label htmlFor="live-session-lifetime">
                {t("settings.voice.liveSession.spendingTotal")}
              </label>
              <CommitField
                id="live-session-lifetime"
                inputMode="decimal"
                value={settings.lifetimeCapUsd.toFixed(2)}
                revision={revision}
                disabled={saving}
                onCommit={(text) => setNumber("lifetimeCapUsd", text)}
              />
            </div>
            <div className="settings-field">
              <label htmlFor="live-session-idle">
                {t("settings.voice.liveSession.quietSeconds")}
              </label>
              <CommitField
                id="live-session-idle"
                inputMode="numeric"
                value={String(settings.idleTimeoutSec)}
                revision={revision}
                disabled={saving}
                onCommit={(text) => setNumber("idleTimeoutSec", text)}
              />
            </div>
          </div>
          <p className="settings-hint">{limitsHint}</p>

          <div className="settings-field">
            <label htmlFor="live-session-still">
              {t("settings.voice.liveSession.stillMsLabel")}
            </label>
            <CommitField
              id="live-session-still"
              inputMode="numeric"
              value={String(settings.liveIdleMs)}
              revision={revision}
              disabled={saving}
              onCommit={(text) => setNumber("liveIdleMs", text)}
            />
            <p className="settings-hint">
              {t("settings.voice.liveSession.stillMsDescription", {
                min: limits.liveIdleMs.min,
                max: limits.liveIdleMs.max,
              })}
            </p>
          </div>

          <LiveSessionReadiness
            readiness={readiness}
            shortcut={settings.shortcut}
            onRecheck={() => void refreshReadiness()}
          />
        </div>
      )}
    </div>
  );
}

function LiveSessionReadiness({
  readiness,
  shortcut,
  onRecheck,
}: {
  readiness: LiveReadinessResult | null;
  shortcut: string;
  onRecheck: () => void;
}) {
  const { t, language } = useTranslation();
  if (!readiness) return null;
  if (!readiness.available) {
    return (
      <div className="dictation-checklist" aria-label={t("settings.voice.liveSession.setupAria")}>
        <p className="settings-hint">{readiness.reason}</p>
      </div>
    );
  }
  const rows = buildLiveReadinessRows(readiness.readiness, shortcut, language);
  return (
    <div className="dictation-checklist" aria-label={t("settings.voice.liveSession.setupAria")}>
      <ul>
        {rows.map(({ action, ...row }) => (
          <li key={row.id} className={row.ok ? "is-ok" : "is-missing"}>
            {row.ok ? (
              <Check size={14} aria-label={t("settings.voice.liveSession.readyAria")} />
            ) : (
              <CircleAlert
                size={14}
                aria-label={t("settings.voice.liveSession.needsAttentionAria")}
              />
            )}
            <span className="dictation-checklist-text">
              <span className="dictation-checklist-label">{row.label}</span>
              {row.detail && <span className="dictation-checklist-detail">{row.detail}</span>}
            </span>
            {action && (
              <button
                type="button"
                className="dictation-checklist-action"
                onClick={() => openSettingsPane(action.target)}
              >
                {action.label}
              </button>
            )}
          </li>
        ))}
      </ul>
      <MicrophonePicker compact />
      <button type="button" className="dictation-checklist-recheck" onClick={onRecheck}>
        {t("settings.voice.liveSession.checkAgain")}
      </button>
    </div>
  );
}
