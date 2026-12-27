import { useCallback, useEffect, useRef, useState } from "react";
import type { MemorySourcesReport } from "../../../shared/memory-health-types";
import type { MemoryHubSource } from "../../../shared/memory-hub-types";
import { hasHostMethod } from "../../host/browser-capabilities";
import type { SupportedLanguage } from "../../i18n";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./memory-knowledge.css";
import "./memory-health.css";
import { SOURCE_FILTERS } from "./MemoryKnowledgeTab";
import { MemorySourcesLists } from "./MemorySourcesLists";
import { SOURCE_LABEL_KEYS } from "./memory-knowledge-model";
import {
  MEMORY_SOURCES_METHODS,
  errorMessage,
  storeLabel,
  type MemoryHealthApi,
} from "./memory-health-model";

const FILTERABLE = new Set(SOURCE_FILTERS.map((entry) => entry.value).filter(Boolean));

const SOURCE_EXPLANATION_KEYS: Record<MemoryHubSource, CatalogStringKey> = {
  user_stated: "settings.memory.source.explanation.userStated",
  user_confirmed: "settings.memory.source.explanation.userConfirmed",
  curated: "settings.memory.source.explanation.curated",
  inferred: "settings.memory.source.explanation.inferred",
  import: "settings.memory.source.explanation.import",
  third_party: "settings.memory.source.explanation.thirdParty",
  system: "settings.memory.source.explanation.system",
};

const STORE_KEYS: Record<string, { labelKey: CatalogStringKey; explanationKey: CatalogStringKey }> =
  {
    memory_hub: {
      labelKey: "settings.memory.sources.store.memoryHub.label",
      explanationKey: "settings.memory.sources.store.memoryHub.explanation",
    },
    kit_file: {
      labelKey: "settings.memory.sources.store.kitFile.label",
      explanationKey: "settings.memory.sources.store.kitFile.explanation",
    },
    agent_tool: {
      labelKey: "settings.memory.sources.store.agentTool.label",
      explanationKey: "settings.memory.sources.store.agentTool.explanation",
    },
    core_candidate: {
      labelKey: "settings.memory.sources.store.coreCandidate.label",
      explanationKey: "settings.memory.sources.store.coreCandidate.explanation",
    },
    dreaming: {
      labelKey: "settings.memory.sources.store.dreaming.label",
      explanationKey: "settings.memory.sources.store.dreaming.explanation",
    },
    import: {
      labelKey: "settings.memory.sources.store.import.label",
      explanationKey: "settings.memory.sources.store.import.explanation",
    },
    mailbox: {
      labelKey: "settings.memory.sources.store.mailbox.label",
      explanationKey: "settings.memory.sources.store.mailbox.explanation",
    },
    awareness: {
      labelKey: "settings.memory.sources.store.awareness.label",
      explanationKey: "settings.memory.sources.store.awareness.explanation",
    },
    adaptive_style: {
      labelKey: "settings.memory.sources.store.adaptiveStyle.label",
      explanationKey: "settings.memory.sources.store.adaptiveStyle.explanation",
    },
    personality: {
      labelKey: "settings.memory.sources.store.personality.label",
      explanationKey: "settings.memory.sources.store.personality.explanation",
    },
    user_profile: {
      labelKey: "settings.memory.sources.store.userProfile.label",
      explanationKey: "settings.memory.sources.store.userProfile.explanation",
    },
    relationship: {
      labelKey: "settings.memory.sources.store.relationship.label",
      explanationKey: "settings.memory.sources.store.relationship.explanation",
    },
    curated: {
      labelKey: "settings.memory.sources.store.curated.label",
      explanationKey: "settings.memory.sources.store.curated.explanation",
    },
    "(none)": {
      labelKey: "settings.memory.sources.store.none.label",
      explanationKey: "settings.memory.sources.store.none.explanation",
    },
  };

const ORIGIN_KEYS: Record<string, CatalogStringKey> = {
  task: "settings.memory.sources.origin.task",
  heartbeat: "settings.memory.sources.origin.heartbeat",
  tool: "settings.memory.sources.origin.tool",
  chronicle: "settings.memory.sources.origin.chronicle",
  playbook: "settings.memory.sources.origin.playbook",
  proactive: "settings.memory.sources.origin.proactive",
  import: "settings.memory.sources.origin.import",
  system: "settings.memory.sources.origin.system",
  unknown: "settings.memory.sources.origin.unknown",
};

function CountCells({
  row,
  language,
}: {
  row: { workspace: number; global: number; contacts: number };
  language: SupportedLanguage;
}) {
  return (
    <>
      <td className="memory-health-num">{row.workspace.toLocaleString(language)}</td>
      <td className="memory-health-num">{row.global.toLocaleString(language)}</td>
      <td className="memory-health-num">{row.contacts.toLocaleString(language)}</td>
    </>
  );
}

function KeyCountList({
  rows,
  label,
  empty,
}: {
  rows: Array<{ key: string; count: number }>;
  label: (key: string) => string;
  empty: string;
}) {
  if (rows.length === 0) return <div className="settings-empty">{empty}</div>;
  return (
    <ul className="memory-health-pills">
      {rows.map((row) => (
        <li key={row.key}>
          {label(row.key)} <span className="memory-knowledge-count">{row.count}</span>
        </li>
      ))}
    </ul>
  );
}

export interface MemorySourcesViewProps {
  report: MemorySourcesReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  /** Open "What CoWork knows" filtered to one source; absent when the tab is unavailable. */
  onShowSource?: (source: MemoryHubSource) => void;
}

/** The Sources tab's markup, without data loading (rendered directly in tests). */
export function MemorySourcesView(props: MemorySourcesViewProps) {
  const { t, language } = useTranslation();
  const { report } = props;
  return (
    <div className="memory-knowledge memory-health">
      <p className="settings-form-hint">{t("settings.memory.sources.hint")}</p>
      <div className="memory-health-toolbar">
        <button
          type="button"
          className="settings-button"
          disabled={props.loading}
          onClick={props.onRefresh}
        >
          {props.loading
            ? t("settings.memory.sources.refreshing")
            : t("settings.memory.sources.refresh")}
        </button>
      </div>
      {props.error && (
        <div role="alert" className="memory-knowledge-error">
          {props.error}
        </div>
      )}
      {props.loading && !report ? (
        <div className="settings-loading">{t("settings.memory.sources.loading")}</div>
      ) : null}
      {report && (
        <>
          <section className="memory-knowledge-group" data-group="facts-by-source">
            <h4>
              {t("settings.memory.sources.factsBySource")}{" "}
              <span className="memory-knowledge-count">{report.facts.total}</span>
            </h4>
            {report.facts.bySource.length === 0 ? (
              <div className="settings-empty">{t("settings.memory.sources.noFacts")}</div>
            ) : (
              <table className="memory-health-table">
                <thead>
                  <tr>
                    <th>{t("settings.memory.sources.col.source")}</th>
                    <th className="memory-health-num">
                      {t("settings.memory.sources.col.thisWorkspace")}
                    </th>
                    <th className="memory-health-num">{t("settings.memory.sources.col.global")}</th>
                    <th className="memory-health-num">
                      {t("settings.memory.sources.col.contacts")}
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {report.facts.bySource.map((row) => (
                    <tr key={row.key} data-source={row.key}>
                      <td>
                        <div className="memory-health-name">{t(SOURCE_LABEL_KEYS[row.key])}</div>
                        <div className="memory-health-explain">
                          {t(SOURCE_EXPLANATION_KEYS[row.key])}
                        </div>
                      </td>
                      <CountCells row={row} language={language} />
                      <td>
                        {props.onShowSource && FILTERABLE.has(row.key) && (
                          <button
                            type="button"
                            className="memory-inline-btn"
                            onClick={() => props.onShowSource?.(row.key)}
                          >
                            {t("settings.memory.sources.show")}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="memory-knowledge-group" data-group="facts-by-store">
            <h4>{t("settings.memory.sources.factsByProducer")}</h4>
            {report.facts.byStore.length === 0 ? (
              <div className="settings-empty">{t("settings.memory.sources.noFacts")}</div>
            ) : (
              <table className="memory-health-table">
                <thead>
                  <tr>
                    <th>{t("settings.memory.sources.col.writtenBy")}</th>
                    <th className="memory-health-num">
                      {t("settings.memory.sources.col.thisWorkspace")}
                    </th>
                    <th className="memory-health-num">{t("settings.memory.sources.col.global")}</th>
                    <th className="memory-health-num">
                      {t("settings.memory.sources.col.contacts")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.facts.byStore.map((row) => {
                    const storeKeys = STORE_KEYS[row.key];
                    const store = storeKeys
                      ? {
                          label: t(storeKeys.labelKey),
                          explanation: t(storeKeys.explanationKey),
                        }
                      : storeLabel(row.key);
                    return (
                      <tr key={row.key} data-store={row.key}>
                        <td>
                          <div className="memory-health-name">{store.label}</div>
                          {store.explanation && (
                            <div className="memory-health-explain">{store.explanation}</div>
                          )}
                        </td>
                        <CountCells row={row} language={language} />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </section>

          <section className="memory-knowledge-group" data-group="archive">
            <h4>
              {t("settings.memory.sources.archive")}{" "}
              <span className="memory-knowledge-count">{report.archive.total}</span>
            </h4>
            <p className="settings-form-hint">
              {t("settings.memory.sources.archiveHint", { private: report.archive.private })}
            </p>
            <KeyCountList
              rows={report.archive.byOrigin}
              label={(key) => {
                const originKey = ORIGIN_KEYS[key];
                return originKey ? t(originKey) : key;
              }}
              empty={t("settings.memory.sources.archiveEmpty")}
            />
            <p className="settings-form-hint">{t("settings.memory.sources.byType")}</p>
            <KeyCountList
              rows={report.archive.byType}
              label={(key) => key.replace(/_/g, " ")}
              empty={t("settings.memory.sources.archiveEmpty")}
            />
          </section>

          <section className="memory-knowledge-group" data-group="connected">
            <h4>{t("settings.memory.sources.connected")}</h4>
            <dl className="memory-health-facts">
              <dt>{t("settings.memory.sources.imports")}</dt>
              <dd>
                {t("settings.memory.sources.importsCount", {
                  archiveRows: report.imports.archiveRows,
                  facts: report.imports.facts,
                })}
              </dd>
              <dt>{t("settings.memory.sources.chronicle")}</dt>
              <dd>
                {t("settings.memory.sources.chronicleCount", {
                  state: report.chronicle.enabled
                    ? t("settings.memory.sources.on")
                    : t("settings.memory.sources.off"),
                  count: report.chronicle.archiveRows,
                })}
              </dd>
              <dt>{t("settings.memory.sources.knowledgeGraph")}</dt>
              <dd>
                {t("settings.memory.sources.knowledgeGraphCount", {
                  entities: report.knowledgeGraph.entities,
                  edges: report.knowledgeGraph.edges,
                  observations: report.knowledgeGraph.observations,
                })}
              </dd>
            </dl>
            {report.knowledgeGraph.byType.length > 0 && (
              <KeyCountList rows={report.knowledgeGraph.byType} label={(key) => key} empty="" />
            )}
          </section>
        </>
      )}
    </div>
  );
}

function healthApi(): MemoryHealthApi {
  return window.electronAPI;
}

export function MemorySourcesTab({
  workspaceId,
  api = healthApi,
  onShowSource,
  canDelete = true,
}: {
  workspaceId: string;
  api?: () => MemoryHealthApi;
  onShowSource?: (source: MemoryHubSource) => void;
  /** The workspace permits deleting memory (imported memories). */
  canDelete?: boolean;
}) {
  const { t } = useTranslation();
  const [report, setReport] = useState<MemorySourcesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const available = MEMORY_SOURCES_METHODS.every((method) => hasHostMethod(method));

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const next = await api().getMemorySources({ workspaceId });
      if (current !== generation.current) return;
      setReport(next);
      setError(null);
    } catch (loadError) {
      if (current !== generation.current) return;
      setError(errorMessage(loadError, t("settings.memory.sources.loadFailed")));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [api, workspaceId, t]);

  useEffect(() => {
    if (!available) return;
    void load();
  }, [load, available]);

  return (
    <>
      {available ? (
        <MemorySourcesView
          report={report}
          loading={loading}
          error={error}
          onRefresh={() => void load()}
          onShowSource={onShowSource}
        />
      ) : (
        <p className="settings-form-hint">{t("settings.memory.sources.notConnected")}</p>
      )}
      <MemorySourcesLists workspaceId={workspaceId} canDelete={canDelete} />
    </>
  );
}
