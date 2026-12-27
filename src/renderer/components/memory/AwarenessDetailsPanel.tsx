import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AwarenessBelief,
  AwarenessConfig,
  AwarenessSource,
  AwarenessSummary,
} from "../../../shared/types";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethods, isBrowserHost } from "../../host/browser-capabilities";
import { parseAwarenessTtlMinutes } from "./memory-settings-model";
import { SettingsBadge } from "./SettingsRow";

type SourcePolicy = AwarenessConfig["sources"][AwarenessSource];

function formatConfidence(confidence: number | undefined, language: SupportedLanguage): string {
  if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
    return translate(language, "settings.memory.awareness.confidenceNotAvailable");
  }
  return `${Math.round(confidence * 100)}%`;
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** A source's TTL field: edited freely, saved on blur or Enter. */
function TtlField(props: {
  source: string;
  value: number;
  disabled: boolean;
  language: SupportedLanguage;
  onSave: (minutes: number) => void;
}) {
  const [draft, setDraft] = useState(String(props.value));
  const [saved, setSaved] = useState(props.value);
  if (saved !== props.value) {
    setSaved(props.value);
    setDraft(String(props.value));
  }
  const commit = () => {
    const minutes = parseAwarenessTtlMinutes(draft);
    if (minutes === null || minutes === props.value) {
      setDraft(String(props.value));
      return;
    }
    setDraft(String(minutes));
    props.onSave(minutes);
  };
  return (
    <input
      className="settings-input"
      type="number"
      aria-label={translate(props.language, "settings.memory.awareness.ttlAria", {
        source: props.source,
      })}
      min={5}
      max={24 * 60}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
      disabled={props.disabled}
    />
  );
}

const POLICY_COLUMNS: ReadonlyArray<{
  key: "enabled" | "allowPromotion" | "allowPromptInjection" | "allowHeartbeat";
  labelKey: CatalogStringKey;
}> = [
  { key: "enabled", labelKey: "settings.memory.awareness.policy.enabled" },
  { key: "allowPromotion", labelKey: "settings.memory.awareness.policy.promote" },
  { key: "allowPromptInjection", labelKey: "settings.memory.awareness.policy.inject" },
  { key: "allowHeartbeat", labelKey: "settings.memory.awareness.policy.heartbeat" },
];

/**
 * Advanced → Awareness details: which local signals awareness may use
 * (all workspaces), this workspace's beliefs and summary.
 */
export function AwarenessDetailsPanel({
  workspaceId,
  awarenessConfig,
  awarenessSaving,
  onUpdateAwarenessSource,
  onError,
}: {
  workspaceId: string;
  awarenessConfig: AwarenessConfig | null;
  awarenessSaving: boolean;
  onUpdateAwarenessSource: (source: AwarenessSource, updates: Partial<SourcePolicy>) => void;
  onError: (message: string) => void;
}) {
  const { t, language } = useTranslation();
  const [beliefs, setBeliefs] = useState<AwarenessBelief[]>([]);
  const [summary, setSummary] = useState<AwarenessSummary | null>(null);
  const alive = useRef(true);
  const report = useRef(onError);
  report.current = onError;
  const canReadAwareness = hasHostMethods("listAwarenessBeliefs", "getAwarenessSummary");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const refreshAwareness = useCallback(async () => {
    if (!canReadAwareness) return;
    try {
      const [nextBeliefs, nextSummary] = await Promise.all([
        window.electronAPI.listAwarenessBeliefs(workspaceId),
        window.electronAPI.getAwarenessSummary(workspaceId),
      ]);
      if (!alive.current) return;
      setBeliefs(nextBeliefs);
      setSummary(nextSummary);
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.awareness.loadFailed")),
        );
    }
  }, [workspaceId, canReadAwareness]);

  const hasAwareness = awarenessConfig !== null;
  useEffect(() => {
    if (hasAwareness) void refreshAwareness();
  }, [hasAwareness, refreshAwareness]);

  const updateBelief = async (belief: AwarenessBelief, patch: Record<string, unknown>) => {
    try {
      await window.electronAPI.updateAwarenessBelief(belief.id, patch);
      await refreshAwareness();
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.awareness.updateFailed")),
        );
    }
  };

  const deleteBelief = async (beliefId: string) => {
    try {
      await window.electronAPI.deleteAwarenessBelief(beliefId);
      await refreshAwareness();
    } catch (error) {
      if (alive.current)
        report.current(
          errorText(error, translate(getLanguage(), "settings.memory.awareness.deleteFailed")),
        );
    }
  };

  return (
    <div className="awareness-details-panel" lang={language}>
      {awarenessConfig && (
        <>
          <p className="settings-form-hint">
            {t("settings.memory.awareness.intro")}
            {isBrowserHost() ? ` ${t("settings.memory.awareness.browserHostNote")}` : ""}
          </p>
          <div className="awareness-grid">
            <div className="awareness-grid-header">
              <div>{t("settings.memory.awareness.column.source")}</div>
              <div>{t("settings.memory.awareness.column.enabled")}</div>
              <div>{t("settings.memory.awareness.column.promote")}</div>
              <div>{t("settings.memory.awareness.column.inject")}</div>
              <div>{t("settings.memory.awareness.column.heartbeat")}</div>
              <div>{t("settings.memory.awareness.column.ttl")}</div>
            </div>
            {(
              Object.entries(awarenessConfig.sources) as Array<[AwarenessSource, SourcePolicy]>
            ).map(([source, policy]) => (
              <div key={source} className="awareness-grid-row">
                <div className="memory-hub-section-title">{source}</div>
                {POLICY_COLUMNS.map((column) => {
                  const label = t(column.labelKey);
                  return (
                    <label key={column.key} className="settings-toggle" title={label}>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={t("settings.memory.awareness.toggleAria", {
                          source,
                          label,
                        })}
                        checked={policy[column.key]}
                        onChange={(event) =>
                          onUpdateAwarenessSource(source, { [column.key]: event.target.checked })
                        }
                        disabled={awarenessSaving}
                      />
                      <span className="toggle-slider" />
                    </label>
                  );
                })}
                <TtlField
                  source={source}
                  value={policy.ttlMinutes}
                  disabled={awarenessSaving}
                  language={language}
                  onSave={(ttlMinutes) => onUpdateAwarenessSource(source, { ttlMinutes })}
                />
              </div>
            ))}
          </div>

          <div className="memory-settings-card-grid">
            <div className="memory-settings-card">
              <div className="memory-hub-section-title">
                {t("settings.memory.awareness.believesHeading")}
              </div>
              <p className="settings-form-hint">{t("settings.memory.awareness.believesHint")}</p>
              {beliefs.length === 0 ? (
                <div className="settings-empty">{t("settings.memory.awareness.noBeliefs")}</div>
              ) : (
                <div className="memory-hub-column">
                  {beliefs.slice(0, 12).map((belief) => (
                    <div key={belief.id} className="memory-settings-item">
                      <div className="memory-hub-row-center">
                        <div className="memory-hub-primary-label">{belief.subject}</div>
                        <SettingsBadge
                          tone={belief.promotionStatus === "confirmed" ? "success" : "neutral"}
                        >
                          {belief.promotionStatus}
                        </SettingsBadge>
                      </div>
                      <div className="memory-hub-text-block-primary">{belief.value}</div>
                      <div className="memory-hub-caption">
                        {t("settings.memory.awareness.beliefMeta", {
                          type: belief.beliefType,
                          confidence: formatConfidence(belief.confidence, language),
                          source: belief.source,
                        })}
                      </div>
                      <div className="memory-hub-chip-row">
                        <button
                          type="button"
                          className="settings-button small"
                          onClick={() =>
                            void updateBelief(belief, {
                              promotionStatus: "confirmed",
                              confidence: 1,
                            })
                          }
                        >
                          {t("settings.memory.awareness.confirm")}
                        </button>
                        <button
                          type="button"
                          className="settings-button small"
                          onClick={() =>
                            void updateBelief(belief, {
                              confidence: Math.max(0.1, belief.confidence - 0.15),
                            })
                          }
                        >
                          {t("settings.memory.awareness.lowerConfidence")}
                        </button>
                        <button
                          type="button"
                          className="settings-button small"
                          onClick={() => void deleteBelief(belief.id)}
                        >
                          {t("settings.memory.awareness.forget")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="memory-settings-card">
              <div className="memory-hub-section-title">
                {t("settings.memory.awareness.currentHeading")}
              </div>
              <p className="settings-form-hint">{t("settings.memory.awareness.currentHint")}</p>
              <div className="memory-hub-inline-primary">
                <strong>{t("settings.memory.awareness.currentFocusLabel")}</strong>{" "}
                {summary?.currentFocus || t("settings.memory.awareness.unknown")}
              </div>
              <div className="memory-hub-top-gap">
                <div className="memory-hub-primary-label">
                  {t("settings.memory.awareness.whatMattersNow")}
                </div>
                {(summary?.whatMattersNow || []).slice(0, 5).map((item) => (
                  <div key={item.id} className="memory-hub-text-block">
                    <div className="memory-hub-text-primary">{item.title}</div>
                    {item.detail && (
                      <div className="memory-hub-inline-secondary-top">{item.detail}</div>
                    )}
                  </div>
                ))}
                {(summary?.whatMattersNow || []).length === 0 && (
                  <p className="settings-form-hint">
                    {t("settings.memory.awareness.noMattersNow")}
                  </p>
                )}
              </div>
              <div className="memory-hub-top-gap-md">
                <div className="memory-hub-primary-label">
                  {t("settings.memory.awareness.dueSoon")}
                </div>
                {(summary?.dueSoon || []).slice(0, 5).map((item) => (
                  <div key={item.id} className="memory-hub-text-block">
                    <div className="memory-hub-text-primary">{item.title}</div>
                    {item.detail && (
                      <div className="memory-hub-inline-secondary-top">{item.detail}</div>
                    )}
                  </div>
                ))}
                {(summary?.dueSoon || []).length === 0 && (
                  <p className="settings-form-hint">{t("settings.memory.awareness.noDueSoon")}</p>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
