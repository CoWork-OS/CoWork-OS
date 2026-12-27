import { useMemo, useEffect, useSyncExternalStore, useState } from "react";
import type { BotWorkItem } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";
import { translate, type CatalogStringKey } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import { BotWorkResultLoader } from "../utils/bot-work-result-loader";
import { hasHostMethods } from "../host/browser-capabilities";
/** The recorded verification verdict, in plain words. */
const verificationKeys: Record<BotWorkItem["verification"], CatalogStringKey> = {
  passed: "bots.result.verdict.passed",
  partial: "bots.result.verdict.partial",
  failed: "bots.result.verdict.failed",
  unverified: "bots.result.verdict.unverified",
};
const outputKeys: Record<
  "matches" | "changed" | "missing" | "unavailable" | "not_current",
  CatalogStringKey
> = {
  matches: "bots.result.output.matches",
  changed: "bots.result.output.changed",
  missing: "bots.result.output.missing",
  unavailable: "bots.result.output.unavailable",
  not_current: "bots.result.output.not_current",
};
/** "3h ago" for recent times, a date for older ones. */
function formatAge(time: number, now = Date.now(), language: SupportedLanguage = "en"): string {
  const minutes = Math.round((now - time) / 60_000);
  if (minutes < 1) return translate(language, "bots.work.ago.justNow");
  if (minutes < 60) return translate(language, "bots.work.ago.minutes", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 48) return translate(language, "bots.work.ago.hours", { count: hours });
  const days = Math.round(hours / 24);
  if (days <= 30) return translate(language, "bots.work.ago.days", { count: days });
  return new Date(time).toLocaleDateString();
}

export function BotWorkResultCard({
  item,
  workspaceId,
  botId,
  onOpenWork,
}: {
  item: BotWorkItem;
  workspaceId: string;
  botId: string;
  onOpenWork: () => void;
}) {
  const { t, language } = useTranslation();
  const [open, setOpen] = useState(false);
  const available =
    hasHostMethods("getBotWorkResult") && typeof window.electronAPI.getBotWorkResult === "function";
  const loader = useMemo(
    () =>
      new BotWorkResultLoader((request) => window.electronAPI.getBotWorkResult(request), {
        workspaceId,
        agentRoleId: botId,
        taskId: item.taskId!,
      }),
    [workspaceId, botId, item.taskId, item.updatedAt],
  );
  const state = useSyncExternalStore(loader.subscribe, loader.getSnapshot);
  useEffect(() => {
    loader.activate();
    if (open && available) void loader.load();
    return () => loader.dispose();
  }, [loader, open, available]);
  const result =
    state.result?.request.workspaceId === workspaceId &&
    state.result.request.agentRoleId === botId &&
    state.result.request.taskId === item.taskId
      ? state.result
      : null;
  return (
    <section className="bot-result-card" aria-label={t("bots.result.aria")} lang={language}>
      <p>{item.resultSummary || t("bots.result.noSummary")}</p>
      <div className="bot-result-row">
        <span className={`bot-result-verdict ${item.verification}`}>
          {t(verificationKeys[item.verification])}
        </span>
        <button
          type="button"
          disabled={!available || !item.taskId}
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          title={available ? undefined : t("bots.result.detailsUnavailable")}
        >
          {open ? t("bots.common.hideDetails") : t("bots.common.details")}
        </button>
        {item.taskId ? (
          <button type="button" onClick={onOpenWork}>
            {t("bots.common.open")}
          </button>
        ) : null}
      </div>
      {open && (
        <div aria-live="polite">
          {state.loading && <p>{t("bots.result.checking")}</p>}
          {state.error && <p role="alert">{state.error}</p>}
          {!state.loading && (
            <button type="button" onClick={() => void loader.load()}>
              {t("bots.common.checkAgain")}
            </button>
          )}
          {result && (
            <>
              {result.contract ? (
                <>
                  <h4>{t("bots.result.goal")}</h4>
                  <p>{result.contract.objective}</p>
                  <p className="bot-work-note">
                    {t("bots.result.savedContractRevision", {
                      version: result.contract.version,
                      status: result.contract.status,
                    })}
                  </p>
                  <h4>{t("bots.result.checks")}</h4>
                  <ul>
                    {result.contract.requirements.map((r) => (
                      <li key={r.id}>
                        <span>{r.description}</span>
                        <p className="bot-work-note">
                          {t("bots.result.requirementEvidence", {
                            required: r.required
                              ? t("bots.result.required")
                              : t("bots.result.optional"),
                            status: r.status,
                            evidence: r.currentEvidence,
                          })}
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p>{t("bots.result.noContract")}</p>
              )}
              <h4>{t("bots.result.files")}</h4>
              {result.outputs.length ? (
                <ul>
                  {result.outputs.map((o) => (
                    <li key={o.id}>
                      <strong>{o.path}</strong>
                      <p>
                        {t("bots.result.revisionLine", {
                          revision: o.revision,
                          check: t(outputKeys[o.check]),
                        })}
                      </p>
                      <p className="bot-work-note">
                        SHA-256: <code>{o.sha256}</code>
                        {o.reason ? ` · ${o.reason}` : ""}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("bots.result.noArtifacts")}</p>
              )}
              <p className="bot-work-note">
                {t("bots.result.checksMadeAt", {
                  date: new Date(result.checkedAt).toLocaleString(),
                })}
              </p>
              <h4>{t("bots.result.sources")}</h4>
              {result.evidence.length ? (
                <ul>
                  {result.evidence.map((e) => (
                    <li key={e.id}>
                      {e.claim}
                      <p className="bot-work-note">
                        {[
                          e.sourceType,
                          e.status,
                          e.basis && e.basis !== "unknown" ? e.basis : "",
                          t("bots.result.captured", {
                            age: formatAge(e.capturedAt, Date.now(), language),
                          }),
                          e.dataAsOf !== undefined
                            ? t("bots.result.dataUpdated", {
                                age: formatAge(e.dataAsOf, Date.now(), language),
                              })
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("bots.result.noEvidence")}</p>
              )}
              {result.truncated && <p className="bot-work-note">{t("bots.result.truncated")}</p>}
              {result.issues.map((issue) => (
                <p key={issue} role="status">
                  {issue}
                </p>
              ))}
            </>
          )}
        </div>
      )}
    </section>
  );
}
