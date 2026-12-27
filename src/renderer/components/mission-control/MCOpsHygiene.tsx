import { useCallback, useEffect, useState } from "react";
import type { HygieneFlag, HygieneItem, HygieneReport, LifecycleKind } from "../../../shared/types";
import { useTranslation } from "../../i18n/useTranslation";
import { translate, type CatalogStringKey } from "../../i18n/catalog";

const KIND_LABEL_KEYS: Record<LifecycleKind, CatalogStringKey> = {
  skill: "missionControl.hygiene.kindSkill",
  playbook: "missionControl.hygiene.kindPlaybook",
  automation: "missionControl.hygiene.kindAutomation",
  trigger: "missionControl.hygiene.kindTrigger",
  rule: "missionControl.hygiene.kindRule",
};

/** What Retire does to each kind, shown on its button. */
const RETIRE_LABEL_KEYS: Record<LifecycleKind, CatalogStringKey> = {
  skill: "missionControl.hygiene.retireDisable",
  playbook: "missionControl.hygiene.retireStopRecalling",
  automation: "missionControl.hygiene.retireDisable",
  trigger: "missionControl.hygiene.retireDisable",
  rule: "missionControl.hygiene.retireArchive",
};

const FLAG_LABEL_KEYS: Record<HygieneFlag, CatalogStringKey> = {
  unused_90: "missionControl.hygiene.flagUnused90",
  unused_60: "missionControl.hygiene.flagUnused60",
  ownerless: "missionControl.hygiene.flagNoOwner",
  broken_dependency: "missionControl.hygiene.flagBrokenDependency",
  rule_without_evidence: "missionControl.hygiene.flagNoEvidence",
};

/**
 * Mission Control > Operations > Hygiene (agent-first roadmap WP9): generated software nobody
 * uses, owns, or that depends on something gone. Proposals only: Retire disables or archives
 * an item where its store can, Keep restarts its idle timer, and nothing is deleted.
 */
export function OpsHygiene({ formatRelativeTime }: { formatRelativeTime: (t?: number) => string }) {
  const { t, language } = useTranslation();
  const api = window.electronAPI;
  const available = Boolean(api?.getHygieneReport);
  const [report, setReport] = useState<HygieneReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const load = useCallback(async () => {
    if (!api?.getHygieneReport) return;
    setLoading(true);
    try {
      setReport(await api.getHygieneReport({ includeAll: showAll }));
    } catch (cause) {
      // Resolve the localized fallback when the async error surfaces.
      setMessage(
        cause instanceof Error
          ? cause.message
          : translate(language, "missionControl.hygiene.loadError"),
      );
    } finally {
      setLoading(false);
    }
  }, [api, showAll, language]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (item: HygieneItem, action: "retire" | "keep") => {
    if (busyKey || !api) return;
    const key = `${item.kind}:${item.id}`;
    setBusyKey(key);
    setMessage(null);
    try {
      const result =
        action === "retire"
          ? await api.retireLifecycleItem({ kind: item.kind, id: item.id })
          : await api.keepLifecycleItem({ kind: item.kind, id: item.id });
      if (!result.success) {
        const error = "error" in result ? result.error : undefined;
        setMessage(
          typeof error === "string" && error
            ? error
            : translate(language, "missionControl.hygiene.thatDidNotWork"),
        );
        return;
      }
      const kindLabel = translate(language, KIND_LABEL_KEYS[item.kind]);
      // Resolve copy when the async notice is emitted, not at module load.
      setMessage(
        action === "retire"
          ? translate(language, "missionControl.hygiene.retiredMessage", {
              kind: kindLabel,
              name: item.name,
            })
          : translate(language, "missionControl.hygiene.keepMessage", {
              kind: kindLabel.toLowerCase(),
              name: item.name,
            }),
      );
      await load();
    } finally {
      setBusyKey(null);
    }
  };

  const saveMeta = async (
    item: HygieneItem,
    patch: { owner?: string; protects?: string; evidence?: string },
  ) => {
    if (!api?.setLifecycleMeta) return;
    const result = await api.setLifecycleMeta({ kind: item.kind, id: item.id, ...patch });
    if (!result.success)
      setMessage(result.error || translate(language, "missionControl.hygiene.saveError"));
    else await load();
  };

  if (!available) {
    return (
      <div className="mc-v2-empty mc-v2-empty-compact">
        {t("missionControl.hygiene.unavailable")}
      </div>
    );
  }

  const items = report?.items ?? [];
  const count = (flag: HygieneFlag) => items.filter((item) => item.flags.includes(flag)).length;

  return (
    <div className="mc-v2-ops-stack">
      <div className="mc-v2-ops-stats">
        {[
          { labelKey: "missionControl.hygiene.statChecked" as const, value: report?.checked ?? 0 },
          { labelKey: "missionControl.hygiene.flagUnused90" as const, value: count("unused_90") },
          { labelKey: "missionControl.hygiene.flagUnused60" as const, value: count("unused_60") },
          { labelKey: "missionControl.hygiene.flagNoOwner" as const, value: count("ownerless") },
          {
            labelKey: "missionControl.hygiene.statBroken" as const,
            value: count("broken_dependency"),
          },
        ].map((stat) => (
          <div key={stat.labelKey} className="mc-v2-ops-stat-card">
            <span className="mc-v2-ops-stat-value">{stat.value}</span>
            <span className="mc-v2-ops-stat-label">{t(stat.labelKey)}</span>
          </div>
        ))}
      </div>
      <div>
        <h3 className="mc-v2-ops-heading">{t("missionControl.hygiene.heading")}</h3>
        <p className="mc-v2-ops-row-subtitle">{t("missionControl.hygiene.description")}</p>
        <label className="mc-v2-planner-field checkbox">
          <input
            type="checkbox"
            checked={showAll}
            onChange={(event) => setShowAll(event.target.checked)}
          />
          <span>{t("missionControl.hygiene.showAll")}</span>
        </label>
        <div className="mc-v2-ops-list">
          {loading && !report ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.hygiene.checking")}
            </div>
          ) : items.length === 0 ? (
            <div className="mc-v2-empty mc-v2-empty-compact">
              {t("missionControl.hygiene.allGood")}
            </div>
          ) : (
            items.map((item) => {
              const key = `${item.kind}:${item.id}`;
              return (
                <div key={key} className="mc-v2-ops-row">
                  <div className="mc-v2-ops-row-main">
                    <div className="mc-v2-ops-row-title">{item.name}</div>
                    <div className="mc-v2-ops-row-subtitle">
                      {t(KIND_LABEL_KEYS[item.kind])} ·{" "}
                      {item.lastUsedAt
                        ? t("missionControl.hygiene.lastUsed", {
                            time: formatRelativeTime(item.lastUsedAt),
                          })
                        : t("missionControl.hygiene.neverUsed")}{" "}
                      ·{" "}
                      {item.useCount === 1
                        ? t("missionControl.hygiene.useOne", { count: item.useCount })
                        : t("missionControl.hygiene.useMany", { count: item.useCount })}
                      {item.nextRunAt
                        ? ` · ${t("missionControl.hygiene.nextRun", {
                            time: formatRelativeTime(item.nextRunAt),
                          })}`
                        : ""}
                    </div>
                    {item.brokenDependencies.length > 0 && (
                      <div className="mc-v2-ops-row-subtitle">
                        {/* Dependency refs are protocol identifiers; they stay raw in the list. */}
                        {t("missionControl.hygiene.dependsOn", {
                          list: item.brokenDependencies
                            .map((ref) => `${ref.kind} ${ref.id}`)
                            .join(", "),
                        })}
                      </div>
                    )}
                    <label className="mc-v2-planner-field">
                      <span>{t("missionControl.hygiene.owner")}</span>
                      <input
                        type="text"
                        defaultValue={item.owner ?? ""}
                        placeholder={t("missionControl.hygiene.ownerPlaceholder")}
                        maxLength={200}
                        onBlur={(event) => {
                          const owner = event.target.value.trim();
                          if (owner !== (item.owner ?? "")) void saveMeta(item, { owner });
                        }}
                      />
                    </label>
                    {item.kind === "rule" && (
                      <>
                        <label className="mc-v2-planner-field">
                          <span>{t("missionControl.hygiene.protects")}</span>
                          <input
                            type="text"
                            defaultValue={item.protects ?? ""}
                            placeholder={t("missionControl.hygiene.protectsPlaceholder")}
                            maxLength={500}
                            onBlur={(event) => {
                              const protects = event.target.value.trim();
                              if (protects !== (item.protects ?? ""))
                                void saveMeta(item, { protects });
                            }}
                          />
                        </label>
                        <label className="mc-v2-planner-field">
                          <span>{t("missionControl.hygiene.evidence")}</span>
                          <input
                            type="text"
                            defaultValue={item.evidence ?? ""}
                            placeholder={t("missionControl.hygiene.evidencePlaceholder")}
                            maxLength={500}
                            onBlur={(event) => {
                              const evidence = event.target.value.trim();
                              if (evidence !== (item.evidence ?? ""))
                                void saveMeta(item, { evidence });
                            }}
                          />
                        </label>
                      </>
                    )}
                  </div>
                  <div className="mc-v2-ops-row-actions">
                    {item.flags.map((flag) => (
                      <span key={flag} className={`mc-v2-ops-pill status-${flag}`}>
                        {t(FLAG_LABEL_KEYS[flag])}
                      </span>
                    ))}
                    <button
                      type="button"
                      className="mc-v2-ops-retry"
                      disabled={Boolean(busyKey)}
                      onClick={() => void act(item, "keep")}
                    >
                      {t("missionControl.hygiene.keep")}
                    </button>
                    <button
                      type="button"
                      className="mc-v2-ops-retry"
                      disabled={Boolean(busyKey)}
                      onClick={() => void act(item, "retire")}
                    >
                      {busyKey === key
                        ? t("missionControl.hygiene.working")
                        : t(RETIRE_LABEL_KEYS[item.kind])}
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
        {message ? <div className="mc-v2-empty mc-v2-empty-compact">{message}</div> : null}
      </div>
    </div>
  );
}
