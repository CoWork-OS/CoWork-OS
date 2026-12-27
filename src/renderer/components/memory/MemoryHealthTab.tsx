import { useCallback, useEffect, useRef, useState } from "react";
import type { MemoryHealthReport } from "../../../shared/memory-health-types";
import { translate } from "../../i18n/catalog";
import { getLanguage } from "../../i18n/index";
import { renderRichTemplate } from "../../i18n/renderRichTemplate";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethod } from "../../host/browser-capabilities";
import "./memory-knowledge.css";
import "./memory-health.css";
import { formatMemoryRelative } from "./memory-settings-model";
import {
  MEMORY_HEALTH_METHODS,
  errorMessage,
  formatHealthThreshold,
  formatHealthValue,
  healthStatusLabel,
  healthStatusTone,
  type MemoryHealthApi,
} from "./memory-health-model";

export interface MemoryHealthViewProps {
  report: MemoryHealthReport | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

/** The Health tab's markup, without data loading (rendered directly in tests). */
export function MemoryHealthView(props: MemoryHealthViewProps) {
  const { report } = props;
  const { t, language } = useTranslation();
  const warnings = report?.checks.filter((check) => check.status === "warn").length ?? 0;
  return (
    <div className="memory-knowledge memory-health" lang={language}>
      <p className="settings-form-hint">
        {renderRichTemplate(t("settings.memory.health.intro"), {
          command: <code>npm run qa:memory-health</code>,
        })}
      </p>
      <div className="memory-health-toolbar">
        <button
          type="button"
          className="settings-button"
          disabled={props.loading}
          onClick={props.onRefresh}
        >
          {props.loading
            ? t("settings.memory.health.checking")
            : t("settings.memory.common.refresh")}
        </button>
        {report && (
          <span className="memory-knowledge-count" role="status">
            {warnings === 0
              ? t("settings.memory.health.allPass")
              : t(
                  warnings === 1
                    ? "settings.memory.health.needsAttention.one"
                    : "settings.memory.health.needsAttention.many",
                  {
                    count: warnings,
                  },
                )}{" "}
            {t("settings.memory.health.checkedAt", {
              when: formatMemoryRelative(report.generatedAt, language),
            })}
          </span>
        )}
      </div>
      {props.error && (
        <div role="alert" className="memory-knowledge-error">
          {props.error}
        </div>
      )}
      {props.loading && !report ? (
        <div className="settings-loading">{t("settings.memory.health.running")}</div>
      ) : null}
      {report && (
        <table className="memory-health-table">
          <thead>
            <tr>
              <th>{t("settings.memory.health.column.status")}</th>
              <th>{t("settings.memory.health.column.check")}</th>
              <th className="memory-health-num">{t("settings.memory.health.column.value")}</th>
              <th>{t("settings.memory.health.column.threshold")}</th>
            </tr>
          </thead>
          <tbody>
            {report.checks.map((check) => (
              <tr key={check.id} data-check={check.id} data-status={check.status}>
                <td>
                  <span
                    className={`settings-badge settings-badge--${healthStatusTone(check.status)}`}
                  >
                    {healthStatusLabel(check.status, language)}
                  </span>
                </td>
                <td>
                  <div className="memory-health-name">{check.label}</div>
                  {check.detail && <div className="memory-health-explain">{check.detail}</div>}
                </td>
                <td className="memory-health-num">{formatHealthValue(check, language)}</td>
                <td className="memory-health-threshold">
                  {formatHealthThreshold(check, language)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function healthApi(): MemoryHealthApi {
  return window.electronAPI;
}

export function MemoryHealthTab({
  workspaceId,
  api = healthApi,
}: {
  workspaceId: string;
  api?: () => MemoryHealthApi;
}) {
  const { t, language } = useTranslation();
  const [report, setReport] = useState<MemoryHealthReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const available = MEMORY_HEALTH_METHODS.every((method) => hasHostMethod(method));

  const load = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const next = await api().getMemoryHealth({ workspaceId });
      if (current !== generation.current) return;
      setReport(next);
      setError(null);
    } catch (loadError) {
      if (current !== generation.current) return;
      setError(
        errorMessage(loadError, translate(getLanguage(), "settings.memory.health.loadFailed")),
      );
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [api, workspaceId]);

  useEffect(() => {
    if (!available) return;
    void load();
  }, [load, available]);

  if (!available) {
    return (
      <p className="settings-form-hint" lang={language}>
        {t("settings.memory.health.notConnected")}
      </p>
    );
  }
  return (
    <MemoryHealthView
      report={report}
      loading={loading}
      error={error}
      onRefresh={() => void load()}
    />
  );
}
