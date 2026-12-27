import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkBreaks from "remark-breaks";
import type { SupportedLanguage } from "../i18n";
import type { Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import type {
  SubconsciousBrainSummary,
  SubconsciousRun,
  SubconsciousSettings,
  SubconsciousTargetDetail,
  SubconsciousTargetSummary,
} from "../../shared/subconscious";
import {
  DEFAULT_SUBCONSCIOUS_SETTINGS,
  SUBCONSCIOUS_TARGET_KINDS,
} from "../../shared/subconscious";

function formatTimestamp(
  value: number | undefined,
  t: Translator,
  language: SupportedLanguage,
): string {
  if (!value) return t("settings.automationStudio.subconscious.never");
  return new Date(value).toLocaleString(language);
}

function formatOutcome(value: string | undefined, t: Translator): string {
  return value ? value.replace(/_/g, " ") : t("settings.automationStudio.subconscious.none");
}

function isUsefulOutcome(value?: string): boolean {
  return value === "dispatch" || value === "notify" || value === "suggest";
}

function formatPercent(value: number | undefined, t: Translator): string {
  if (typeof value !== "number") {
    return t("settings.automationStudio.subconscious.notAvailable");
  }
  return `${Math.round(value * 100)}%`;
}

export function runImpactLabel(t: Translator, run?: SubconsciousRun): string {
  if (!run) return t("settings.automationStudio.subconscious.impact.noRuns");
  if (run.dispatchStatus === "dispatched") {
    return t("settings.automationStudio.subconscious.impact.createdFollowUp");
  }
  if (run.dispatchStatus === "completed") {
    return t("settings.automationStudio.subconscious.impact.deliveredOutcome");
  }
  if (run.permissionDecision === "escalated") {
    return t("settings.automationStudio.subconscious.impact.waitingInput");
  }
  if (run.outcome === "sleep")
    return t("settings.automationStudio.subconscious.impact.stayedQuiet");
  if (run.outcome === "failed") {
    return t("settings.automationStudio.subconscious.impact.needsAttention");
  }
  if (isUsefulOutcome(run.outcome)) {
    return t("settings.automationStudio.subconscious.impact.producedRecommendation");
  }
  return t("settings.automationStudio.subconscious.impact.recordedContext");
}

const mdPlugins = [remarkGfm, remarkBreaks];

function Md({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={mdPlugins}
      components={{ p: ({ children }) => <span>{children}</span> }}
    >
      {text}
    </ReactMarkdown>
  );
}

export function SubconsciousSettingsPanel(props?: {
  initialWorkspaceId?: string;
  onOpenTask?: (taskId: string) => void;
}) {
  const { t, language } = useTranslation();
  const [settings, setSettings] = useState<SubconsciousSettings>(DEFAULT_SUBCONSCIOUS_SETTINGS);
  const [brain, setBrain] = useState<SubconsciousBrainSummary | null>(null);
  const [targets, setTargets] = useState<SubconsciousTargetSummary[]>([]);
  const [selectedTargetKey, setSelectedTargetKey] = useState("");
  const [detail, setDetail] = useState<SubconsciousTargetDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  const activeRuns = useMemo(
    () =>
      detail?.recentRuns.filter((run) =>
        ["collecting_evidence", "ideating", "critiquing", "synthesizing", "dispatching"].includes(
          run.stage,
        ),
      ) || [],
    [detail],
  );
  const valueLedger = useMemo(() => {
    const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const recentTargets = targets.filter(
      (target) => (target.lastRunAt || target.lastActionAt || 0) >= recentCutoff,
    );
    const dispatched = recentTargets.filter(
      (target) => target.lastDispatchStatus === "dispatched",
    ).length;
    const suggested = recentTargets.filter(
      (target) => target.lastMeaningfulOutcome === "suggest",
    ).length;
    const quiet = recentTargets.filter((target) => target.lastMeaningfulOutcome === "sleep").length;
    const attention = targets.filter(
      (target) => target.health === "blocked" || target.lastMeaningfulOutcome === "defer",
    ).length;
    return {
      dispatched,
      suggested,
      quiet,
      attention,
      useful: dispatched + suggested,
    };
  }, [targets]);
  const selectedValue = useMemo(() => {
    const latestRun = detail?.recentRuns[0];
    const dispatch = detail?.dispatchHistory[0];
    const topEvidence = detail?.latestEvidence.slice(0, 3).map((item) => item.summary) || [];
    return {
      latestRun,
      dispatch,
      topEvidence,
      impact: runImpactLabel(t, latestRun),
      confidence: formatPercent(latestRun?.confidence, t),
      evidenceFreshness: formatPercent(latestRun?.evidenceFreshness, t),
    };
  }, [detail, t]);

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    if (!selectedTargetKey) return;
    void loadTargetDetail(selectedTargetKey);
  }, [selectedTargetKey]);

  const load = async () => {
    try {
      setLoading(true);
      const [nextSettings, nextBrain, nextTargets] = await Promise.all([
        window.electronAPI.getSubconsciousSettings().catch(() => DEFAULT_SUBCONSCIOUS_SETTINGS),
        window.electronAPI.getSubconsciousBrain().catch(() => null),
        window.electronAPI
          .listSubconsciousTargets(props?.initialWorkspaceId)
          .catch(() => [] as SubconsciousTargetSummary[]),
      ]);
      setSettings(nextSettings);
      setBrain(nextBrain);
      setTargets(nextTargets);
      const preferred =
        nextTargets.find((target) => target.key === selectedTargetKey)?.key ||
        nextTargets[0]?.key ||
        "";
      setSelectedTargetKey(preferred);
      if (preferred) {
        await loadTargetDetail(preferred);
      } else {
        setDetail(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const loadTargetDetail = async (targetKey: string) => {
    const next = await window.electronAPI.getSubconsciousTargetDetail(targetKey);
    setDetail(next);
  };

  const saveSettings = async (updates: Partial<SubconsciousSettings>) => {
    const next: SubconsciousSettings = {
      ...settings,
      ...updates,
      dispatchDefaults: {
        ...settings.dispatchDefaults,
        ...updates.dispatchDefaults,
        defaultKinds: {
          ...settings.dispatchDefaults.defaultKinds,
          ...updates.dispatchDefaults?.defaultKinds,
        },
      },
      perExecutorPolicy: {
        ...settings.perExecutorPolicy,
        ...updates.perExecutorPolicy,
        codeChangeTask: {
          ...settings.perExecutorPolicy.codeChangeTask,
          ...updates.perExecutorPolicy?.codeChangeTask,
        },
      },
    };
    try {
      setBusy(true);
      const saved = await window.electronAPI.saveSubconsciousSettings(next);
      setSettings(saved);
      setMessage(t("settings.automationStudio.subconscious.settingsSavedMessage"));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const runNow = async (targetKey?: string) => {
    try {
      setBusy(true);
      const run = await window.electronAPI.runSubconsciousNow(targetKey);
      setMessage(
        run
          ? t("settings.automationStudio.subconscious.runCompletedMessage", {
              id: run.id,
              stage: run.stage,
            })
          : t("settings.automationStudio.subconscious.noEligibleTargetMessage"),
      );
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    try {
      setBusy(true);
      const result = await window.electronAPI.refreshSubconsciousTargets();
      setMessage(
        t(
          result.targetCount === 1
            ? "settings.automationStudio.subconscious.refreshMessage.one"
            : "settings.automationStudio.subconscious.refreshMessage.many",
          { targets: result.targetCount, evidence: result.evidenceCount },
        ),
      );
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const dismissTarget = async () => {
    if (!selectedTargetKey) return;
    try {
      setBusy(true);
      await window.electronAPI.dismissSubconsciousTarget(selectedTargetKey);
      setMessage(t("settings.automationStudio.subconscious.targetDismissedMessage"));
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const resetHistory = async () => {
    const confirmed = window.confirm(t("settings.automationStudio.subconscious.resetConfirm"));
    if (!confirmed) return;
    try {
      setBusy(true);
      const result = await window.electronAPI.resetSubconsciousHistory();
      const total =
        result.deleted.targets +
        result.deleted.runs +
        result.deleted.hypotheses +
        result.deleted.critiques +
        result.deleted.decisions +
        result.deleted.backlogItems +
        result.deleted.dispatchRecords;
      setMessage(
        t(
          total === 1
            ? "settings.automationStudio.subconscious.resetMessage.one"
            : "settings.automationStudio.subconscious.resetMessage.many",
          { count: total },
        ),
      );
      await load();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="sc-loading" lang={language}>
        {t("settings.automationStudio.subconscious.loading")}
      </div>
    );
  }

  return (
    <div className="sc-panel" lang={language}>
      {/* Header */}
      <div>
        <div className="sc-header">
          <h2 className="sc-title">{t("settings.automationStudio.subconscious.title")}</h2>
        </div>
        <p className="sc-subtitle">{t("settings.automationStudio.subconscious.subtitle")}</p>
      </div>

      {message ? <div className="sc-message">{message}</div> : null}

      {/* Status cards */}
      <div className="sc-status-row">
        <div className="sc-status-card">
          <div className="sc-status-label">{t("settings.automationStudio.subconscious.title")}</div>
          <div className="sc-status-value">{brain?.status || "idle"}</div>
          <div className="sc-status-meta">
            {t("settings.automationStudio.subconscious.triggeredByHeartbeat", {
              mode: settings.autonomyMode.replace(/_/g, " "),
            })}
          </div>
        </div>
        <div className="sc-status-card">
          <div className="sc-status-label">
            {t("settings.automationStudio.subconscious.targetsLabel")}
          </div>
          <div className="sc-status-value">{brain?.targetCount || targets.length}</div>
          <div className="sc-status-meta">
            {t("settings.automationStudio.subconscious.activeRunsCount", {
              count: brain?.activeRunCount || 0,
            })}
          </div>
        </div>
        <div className="sc-status-card">
          <div className="sc-status-label">
            {t("settings.automationStudio.subconscious.latestRunLabel")}
          </div>
          <div className="sc-status-value" style={{ fontSize: 16 }}>
            {formatTimestamp(brain?.lastRunAt, t, language)}
          </div>
          <div className="sc-status-meta">
            {t("settings.automationStudio.subconscious.reflectionAt", {
              time: formatTimestamp(brain?.lastDreamAt, t, language),
            })}
          </div>
        </div>
      </div>

      <div>
        <div className="sc-card-title">
          {t("settings.automationStudio.subconscious.whatChangedTitle")}
        </div>
        <div className="sc-status-row">
          <div className="sc-status-card">
            <div className="sc-status-label">
              {t("settings.automationStudio.subconscious.usefulOutputsLabel")}
            </div>
            <div className="sc-status-value">{valueLedger.useful}</div>
            <div className="sc-status-meta">
              {t(
                valueLedger.dispatched === 1
                  ? "settings.automationStudio.subconscious.weeklyTasks.one"
                  : "settings.automationStudio.subconscious.weeklyTasks.many",
                { count: valueLedger.dispatched },
              )}
              {", "}
              {t(
                valueLedger.suggested === 1
                  ? "settings.automationStudio.subconscious.weeklySuggestions.one"
                  : "settings.automationStudio.subconscious.weeklySuggestions.many",
                { count: valueLedger.suggested },
              )}
            </div>
          </div>
          <div className="sc-status-card">
            <div className="sc-status-label">
              {t("settings.automationStudio.subconscious.noiseAvoidedLabel")}
            </div>
            <div className="sc-status-value">{valueLedger.quiet}</div>
            <div className="sc-status-meta">
              {t("settings.automationStudio.subconscious.noiseAvoidedMeta")}
            </div>
          </div>
          <div className="sc-status-card">
            <div className="sc-status-label">
              {t("settings.automationStudio.subconscious.needsAttentionLabel")}
            </div>
            <div className="sc-status-value">{valueLedger.attention}</div>
            <div className="sc-status-meta">
              {t("settings.automationStudio.subconscious.needsAttentionMeta")}
            </div>
          </div>
        </div>
      </div>

      {/* Policy controls */}
      <div className="sc-card">
        <div className="sc-card-title">
          {t("settings.automationStudio.subconscious.policyControlsTitle")}
        </div>
        <div className="sc-controls-grid">
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.enabled}
              disabled={busy}
              onChange={(event) => void saveSettings({ enabled: event.target.checked })}
            />
            <span>{t("settings.automationStudio.subconscious.enableLabel")}</span>
          </label>
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.autoRun}
              disabled={busy}
              onChange={(event) => void saveSettings({ autoRun: event.target.checked })}
            />
            <span>{t("settings.automationStudio.subconscious.heartbeatReflectionLabel")}</span>
          </label>
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.dispatchDefaults.autoDispatch}
              disabled={busy}
              onChange={(event) =>
                void saveSettings({
                  dispatchDefaults: {
                    ...settings.dispatchDefaults,
                    autoDispatch: event.target.checked,
                  },
                })
              }
            />
            <span>{t("settings.automationStudio.subconscious.autoCreateLabel")}</span>
          </label>
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.journalingEnabled}
              disabled={busy}
              onChange={(event) => void saveSettings({ journalingEnabled: event.target.checked })}
            />
            <span>{t("settings.automationStudio.subconscious.dailyJournalingLabel")}</span>
          </label>
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.dreamsEnabled}
              disabled={busy}
              onChange={(event) => void saveSettings({ dreamsEnabled: event.target.checked })}
            />
            <span>{t("settings.automationStudio.subconscious.reflectionDistillationLabel")}</span>
          </label>
          <label className="sc-checkbox">
            <input
              type="checkbox"
              checked={settings.catchUpOnRestart}
              disabled={busy}
              onChange={(event) => void saveSettings({ catchUpOnRestart: event.target.checked })}
            />
            <span>{t("settings.automationStudio.subconscious.catchUpRestartLabel")}</span>
          </label>
          <label className="sc-input-group">
            <span className="sc-input-label">
              {t("settings.automationStudio.subconscious.heartbeatWindowLabel")}
            </span>
            <input
              type="number"
              min={15}
              value={settings.cadenceMinutes}
              disabled={busy}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  cadenceMinutes: Number(event.target.value || 15),
                }))
              }
              onBlur={() => void saveSettings({ cadenceMinutes: settings.cadenceMinutes })}
            />
          </label>
          <label className="sc-input-group">
            <span className="sc-input-label">
              {t("settings.automationStudio.subconscious.synthesisCadenceLabel")}
            </span>
            <input
              type="number"
              min={1}
              value={settings.dreamCadenceHours}
              disabled={busy}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  dreamCadenceHours: Number(event.target.value || 24),
                }))
              }
              onBlur={() => void saveSettings({ dreamCadenceHours: settings.dreamCadenceHours })}
            />
          </label>
          <label className="sc-input-group">
            <span className="sc-input-label">
              {t("settings.automationStudio.subconscious.hypothesesPerRunLabel")}
            </span>
            <input
              type="number"
              min={3}
              max={5}
              value={settings.maxHypothesesPerRun}
              disabled={busy}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  maxHypothesesPerRun: Number(event.target.value || 3),
                }))
              }
              onBlur={() =>
                void saveSettings({ maxHypothesesPerRun: settings.maxHypothesesPerRun })
              }
            />
          </label>
          <label className="sc-input-group">
            <span className="sc-input-label">
              {t("settings.automationStudio.subconscious.artifactRetentionLabel")}
            </span>
            <input
              type="number"
              min={1}
              value={settings.artifactRetentionDays}
              disabled={busy}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  artifactRetentionDays: Number(event.target.value || 1),
                }))
              }
              onBlur={() =>
                void saveSettings({ artifactRetentionDays: settings.artifactRetentionDays })
              }
            />
          </label>
          <label className="sc-input-group">
            <span className="sc-input-label">
              {t("settings.automationStudio.subconscious.autonomyModeLabel")}
            </span>
            <select
              value={settings.autonomyMode}
              disabled={busy}
              onChange={(event) =>
                void saveSettings({
                  autonomyMode: event.target.value as SubconsciousSettings["autonomyMode"],
                })
              }
            >
              <option value="recommendation_first">
                {t("settings.automationStudio.subconscious.autonomyRecommendationFirst")}
              </option>
              <option value="balanced_autopilot">
                {t("settings.automationStudio.subconscious.autonomyBalancedAutopilot")}
              </option>
              <option value="strong_autonomy">
                {t("settings.automationStudio.subconscious.autonomyStrongAutonomy")}
              </option>
            </select>
          </label>
        </div>
        <div className="sc-target-kinds">
          <div className="sc-target-kinds-label">
            {t("settings.automationStudio.subconscious.enabledTargetKindsLabel")}
          </div>
          <div className="sc-target-kinds-row">
            {SUBCONSCIOUS_TARGET_KINDS.map((kind) => {
              const isActive = settings.enabledTargetKinds.includes(kind);
              return (
                <label key={kind} className={`sc-kind-chip${isActive ? " active" : ""}`}>
                  <input
                    type="checkbox"
                    checked={isActive}
                    disabled={busy}
                    onChange={(event) => {
                      const nextKinds = event.target.checked
                        ? [...settings.enabledTargetKinds, kind]
                        : settings.enabledTargetKinds.filter((entry) => entry !== kind);
                      void saveSettings({
                        enabledTargetKinds: nextKinds.length ? nextKinds : [kind],
                      });
                    }}
                  />
                  <span>{kind}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="sc-target-kinds">
          <div className="sc-target-kinds-label">
            {t("settings.automationStudio.subconscious.durableTargetKindsLabel")}
          </div>
          <div className="sc-target-kinds-row">
            {SUBCONSCIOUS_TARGET_KINDS.map((kind) => {
              const isActive = settings.durableTargetKinds.includes(kind);
              return (
                <label
                  key={`durable-${kind}`}
                  className={`sc-kind-chip${isActive ? " active" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={isActive}
                    disabled={busy}
                    onChange={(event) => {
                      const nextKinds = event.target.checked
                        ? [...new Set([...settings.durableTargetKinds, kind])]
                        : settings.durableTargetKinds.filter((entry) => entry !== kind);
                      void saveSettings({ durableTargetKinds: nextKinds });
                    }}
                  />
                  <span>{kind}</span>
                </label>
              );
            })}
          </div>
        </div>
        <div className="sc-target-kinds">
          <div className="sc-target-kinds-label">
            {t("settings.automationStudio.subconscious.notificationIntentsLabel")}
          </div>
          <div className="sc-target-kinds-row">
            {(
              [
                ["inputNeeded", t("settings.automationStudio.subconscious.intentInputNeeded")],
                [
                  "importantActionTaken",
                  t("settings.automationStudio.subconscious.intentImportantAction"),
                ],
                [
                  "completedWhileAway",
                  t("settings.automationStudio.subconscious.intentCompletedWhileAway"),
                ],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="sc-kind-chip active">
                <input
                  type="checkbox"
                  checked={
                    settings.notificationPolicy[
                      key as keyof SubconsciousSettings["notificationPolicy"]
                    ] as boolean
                  }
                  disabled={busy}
                  onChange={(event) =>
                    void saveSettings({
                      notificationPolicy: {
                        ...settings.notificationPolicy,
                        [key]: event.target.checked,
                      },
                    })
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>
      </div>

      {/* Action buttons */}
      <div className="sc-actions">
        <button className="sc-btn primary" disabled={busy} onClick={() => void refresh()}>
          {t("settings.automationStudio.subconscious.refreshEvidenceButton")}
        </button>
        <button className="sc-btn primary" disabled={busy} onClick={() => void runNow()}>
          {t("settings.automationStudio.subconscious.runGlobalButton")}
        </button>
        <button
          className="sc-btn"
          disabled={busy || !selectedTargetKey}
          onClick={() => void runNow(selectedTargetKey)}
        >
          {t("settings.automationStudio.subconscious.runSelectedButton")}
        </button>
        <button
          className="sc-btn"
          disabled={busy || !selectedTargetKey}
          onClick={() => void dismissTarget()}
        >
          {t("settings.automationStudio.subconscious.dismissTargetButton")}
        </button>
        <button className="sc-btn danger" disabled={busy} onClick={() => void resetHistory()}>
          {t("settings.automationStudio.subconscious.resetHistoryButton")}
        </button>
      </div>

      {/* Targets + detail */}
      <div className="sc-body">
        {/* Left: target list */}
        <div className="sc-card">
          <div className="sc-card-title">
            {t("settings.automationStudio.subconscious.targetsLabel")}
          </div>
          <div className="sc-targets-list">
            {targets.map((target) => (
              <button
                key={target.key}
                type="button"
                onClick={() => setSelectedTargetKey(target.key)}
                className={`sc-target-btn${selectedTargetKey === target.key ? " selected" : ""}`}
              >
                <div className="sc-target-top">
                  <span className="sc-target-name">{target.target.label}</span>
                  <span className={`sc-target-health ${target.health}`}>
                    <span className="sc-health-dot" />
                    {target.health}
                  </span>
                </div>
                <div className="sc-target-meta">
                  {t("settings.automationStudio.subconscious.targetMeta", {
                    kind: target.target.kind,
                    persistence: target.persistence,
                    backlog: target.backlogCount,
                    outcome: formatOutcome(target.lastMeaningfulOutcome, t),
                  })}
                </div>
              </button>
            ))}
            {targets.length === 0 ? (
              <div className="sc-target-empty">
                {t("settings.automationStudio.subconscious.noTargetsYet")}
              </div>
            ) : null}
          </div>
        </div>

        {/* Right: detail pane */}
        <div className="sc-detail-stack">
          <div className="sc-card">
            <div className="sc-card-title">
              {t("settings.automationStudio.subconscious.selectedTargetTitle")}
            </div>
            {detail ? (
              <div className="sc-detail-stack">
                <div className="sc-detail-header">
                  <div className="sc-detail-name">{detail.target.target.label}</div>
                  <div className="sc-detail-meta">
                    {t("settings.automationStudio.subconscious.detailMeta", {
                      kind: detail.target.target.kind,
                      persistence: detail.target.persistence,
                      health: detail.target.health,
                      lastRun: formatTimestamp(detail.target.lastRunAt, t, language),
                      outcome: formatOutcome(detail.target.lastMeaningfulOutcome, t),
                    })}
                  </div>
                </div>
                <label className="sc-checkbox">
                  <input
                    type="checkbox"
                    checked={settings.trustedTargetKeys.includes(detail.target.key)}
                    disabled={busy}
                    onChange={(event) => {
                      const next = event.target.checked
                        ? [...new Set([...settings.trustedTargetKeys, detail.target.key])]
                        : settings.trustedTargetKeys.filter((key) => key !== detail.target.key);
                      void saveSettings({ trustedTargetKeys: next });
                    }}
                  />
                  <span>{t("settings.automationStudio.subconscious.trustedLabel")}</span>
                </label>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.benefitSummaryTitle")}
                  </div>
                  <div className="sc-detail-winner">
                    <div className="sc-detail-winner-text">
                      <Md text={`**${selectedValue.impact}**`} />
                    </div>
                    <div className="sc-detail-winner-rec">
                      {t("settings.automationStudio.subconscious.confidenceLine", {
                        confidence: selectedValue.confidence,
                        freshness: selectedValue.evidenceFreshness,
                        dispatch:
                          selectedValue.dispatch?.status ||
                          t("settings.automationStudio.subconscious.none"),
                      })}
                    </div>
                    {selectedValue.topEvidence.length ? (
                      <ul className="sc-detail-list">
                        {selectedValue.topEvidence.map((item, index) => (
                          <li key={`${index}-${item}`}>
                            <Md text={item} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="sc-detail-empty">
                        {t("settings.automationStudio.subconscious.noActionableEvidence")}
                      </div>
                    )}
                  </div>
                </div>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.latestEvidenceTitle")}
                  </div>
                  <ul className="sc-detail-list">
                    {detail.latestEvidence.slice(0, 5).map((item) => (
                      <li key={item.id}>
                        <Md text={item.summary + (item.details ? ` — ${item.details}` : "")} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.hypothesesTitle")}
                  </div>
                  <ul className="sc-detail-list">
                    {detail.latestHypotheses.map((item) => (
                      <li key={item.id}>
                        <Md text={`**${item.title}:** ${item.summary}`} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.critiqueTitle")}
                  </div>
                  <ul className="sc-detail-list">
                    {detail.latestCritiques.map((item) => (
                      <li key={item.id}>
                        <Md text={`**${item.verdict}:** ${item.objection}`} />
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.winnerTitle")}
                  </div>
                  {detail.latestDecision ? (
                    <div className="sc-detail-winner">
                      <div className="sc-detail-winner-text">
                        <Md text={detail.latestDecision.winnerSummary} />
                      </div>
                      {detail.latestDecision.recommendation ? (
                        <div className="sc-detail-winner-rec">
                          <Md text={detail.latestDecision.recommendation} />
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <div className="sc-detail-empty">
                      {t("settings.automationStudio.subconscious.noWinnerYet")}
                    </div>
                  )}
                </div>
                <div>
                  <div className="sc-detail-section-title">
                    {t("settings.automationStudio.subconscious.operatorTimelineTitle")}
                  </div>
                  {detail.journal.length ? (
                    <ul className="sc-detail-list">
                      {detail.journal.slice(0, 8).map((entry) => (
                        <li key={entry.id}>
                          <Md
                            text={`**${entry.kind}** · ${formatTimestamp(entry.createdAt, t, language)} · ${entry.summary}${entry.details ? ` — ${entry.details}` : ""}`}
                          />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="sc-detail-empty">
                      {t("settings.automationStudio.subconscious.noJournalEntries")}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="sc-detail-empty">
                {t("settings.automationStudio.subconscious.selectTargetHint")}
              </div>
            )}
          </div>

          <div className="sc-bottom-grid">
            <div className="sc-card">
              <div className="sc-card-title">
                {t("settings.automationStudio.subconscious.namespacedBacklogTitle")}
              </div>
              {detail?.backlog.length ? (
                <ul className="sc-detail-list">
                  {detail.backlog.slice(0, 8).map((item) => (
                    <li key={item.id}>
                      <Md text={`**${item.title}**: ${item.summary}`} />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sc-detail-empty">
                  {t("settings.automationStudio.subconscious.noBacklogItems")}
                </div>
              )}
            </div>

            <div className="sc-card">
              <div className="sc-card-title">
                {t("settings.automationStudio.subconscious.learningCandidatesTitle")}
              </div>
              {detail?.memory.length ? (
                <ul className="sc-detail-list">
                  {detail.memory.slice(0, 8).map((item) => (
                    <li key={item.id}>
                      <Md
                        text={`**${item.bucket}**: ${item.summary}${item.stale ? ` ${t("settings.automationStudio.subconscious.staleMarker")}` : ""}`}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sc-detail-empty">
                  {t("settings.automationStudio.subconscious.noLearningCandidates")}
                </div>
              )}
            </div>
          </div>

          <div className="sc-bottom-grid">
            <div className="sc-card">
              <div className="sc-card-title">
                {t("settings.automationStudio.subconscious.dispatchHistoryTitle")}
              </div>
              {detail?.dispatchHistory.length ? (
                <ul className="sc-detail-list">
                  {detail.dispatchHistory.slice(0, 8).map((item) => (
                    <li key={item.id}>
                      <Md text={`**${item.kind}**: ${item.summary}`} />
                      {item.taskId && props?.onOpenTask ? (
                        <>
                          {" "}
                          <button
                            type="button"
                            onClick={() => props.onOpenTask?.(item.taskId!)}
                            className="sc-link-btn"
                          >
                            {t("settings.automationStudio.subconscious.openTaskButton")}
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sc-detail-empty">
                  {t("settings.automationStudio.subconscious.noDispatchesYet")}
                </div>
              )}
            </div>

            <div className="sc-card">
              <div className="sc-card-title">
                {t("settings.automationStudio.subconscious.reflectionsTitle")}
              </div>
              {detail?.dreams.length ? (
                <ul className="sc-detail-list">
                  {detail.dreams.slice(0, 5).map((dream) => (
                    <li key={dream.id}>
                      <Md
                        text={`**${formatTimestamp(dream.createdAt, t, language)}**: ${dream.digest.join(" | ")}`}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="sc-detail-empty">
                  {t("settings.automationStudio.subconscious.noReflectionsYet")}
                </div>
              )}
            </div>
          </div>

          <div className="sc-card">
            <div className="sc-card-title">
              {t("settings.automationStudio.subconscious.activeRunsTitle")}
            </div>
            {activeRuns.length ? (
              <ul className="sc-detail-list">
                {activeRuns.map((run: SubconsciousRun) => (
                  <li key={run.id}>
                    {run.id} — {run.stage}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="sc-detail-empty">
                {t("settings.automationStudio.subconscious.noActiveRuns")}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
