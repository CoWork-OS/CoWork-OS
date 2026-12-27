import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  AgentImportDetection,
  AgentImportItemResult,
  AgentImportResult,
  AgentImportSource,
  Workspace,
} from "../../../shared/types";
import { AGENT_IMPORT_SOURCE_NAMES, isTempWorkspaceId } from "../../../shared/types";
import type { CatalogStringKey, Translator } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import "./agent-import.css";

const SOURCE_NAMES = AGENT_IMPORT_SOURCE_NAMES;

const STATUS_KEY: Record<AgentImportItemResult["status"], CatalogStringKey | null> = {
  imported: "agentImport.status.imported",
  ready: null,
  skipped: "agentImport.status.skipped",
  failed: "agentImport.status.failed",
};

/**
 * Wire reasons emitted by src/electron/agent-import/apply.ts (plus plan.ts's secrets opt-in
 * reason) stay English on the wire — the main-process tests pin them literally. The renderer
 * maps the known ones to catalog keys and falls back to the literal text for OS errors and
 * unknown messages.
 */
const REASON_KEY_BY_WIRE: Readonly<Record<string, CatalogStringKey>> = {
  "CoWork already has a custom persona; replace it in Settings > Personality.":
    "agentImport.reason.personaExists",
  "Already imported.": "agentImport.reason.alreadyImported",
  "The memory folder is off; turn it on in Settings > Memory.": "agentImport.reason.memoryOff",
  "Nothing was written.": "agentImport.reason.nothingWritten",
  "No value.": "agentImport.reason.noValue",
  "CoWork already has a key for this provider.": "agentImport.reason.providerKeyExists",
  "CoWork already has a working model; change it in Settings > Models.":
    "agentImport.reason.modelExists",
  "No model name; pick one in Settings > Models.": "agentImport.reason.noModelName",
  "No bot token.": "agentImport.reason.noBotToken",
  "Already allowed.": "agentImport.reason.alreadyAllowed",
  "Choose a workspace to put scheduled tasks in.": "agentImport.reason.chooseWorkspaceTasks",
  "Choose a workspace for these instructions.": "agentImport.reason.chooseWorkspaceInstructions",
  "CoWork already has response guidance; add to it in Settings > Personality > Instructions.":
    "agentImport.reason.guidanceExists",
  "CoWork already has this server.": "agentImport.reason.serverExists",
  "Nothing to import.": "agentImport.reason.nothingToImport",
  "Left out.": "agentImport.reason.leftOut",
  "Added switched off; turn it on in Settings > Channels.": "agentImport.reason.channelAddedNote",
  "Credentials are left out unless you include them.": "agentImport.reason.secretsOptIn",
};

/** Localizes a known apply.ts wire reason; unknown or OS error text stays literal. */
export function localizeImportReason(t: Translator, reason: string): string {
  if (Object.hasOwn(REASON_KEY_BY_WIRE, reason)) {
    return t(REASON_KEY_BY_WIRE[reason]);
  }
  const providerKey = /^No (.+) key; include credentials or add one in Settings > Models\.$/.exec(
    reason,
  );
  if (providerKey) {
    return t("agentImport.reason.noProviderKey", { provider: providerKey[1] });
  }
  const channel = /^A (.+) channel is already set up\.$/.exec(reason);
  if (channel) {
    return t("agentImport.reason.channelExists", { channel: channel[1] });
  }
  const written = /^(\d+) written$/.exec(reason);
  if (written) {
    return t("agentImport.reason.writtenCount", { count: Number(written[1]) });
  }
  const writtenOfTotal = /^(\d+) of (\d+) written; skipped: (.+)$/.exec(reason);
  if (writtenOfTotal) {
    return t("agentImport.reason.writtenOfTotal", {
      written: Number(writtenOfTotal[1]),
      total: Number(writtenOfTotal[2]),
      skipped: writtenOfTotal[3],
    });
  }
  const inboxNotes = /^(\d+) notes in the memory inbox to review$/.exec(reason);
  if (inboxNotes) {
    return t("agentImport.reason.inboxNotes", { count: Number(inboxNotes[1]) });
  }
  return reason;
}

/**
 * Result rows shown after an import. Items the user left out are filtered against the wire
 * value "Left out." (pinned by the main-process tests), never against a localized string.
 */
export function importResultItems(
  items: readonly AgentImportItemResult[],
): AgentImportItemResult[] {
  return items.filter((item) => item.status !== "skipped" || item.reason !== "Left out.");
}

export interface AgentImportPanelProps {
  /** Preselected workspace for scheduled tasks, instructions and agent notes. */
  workspaceId?: string;
  /** Onboarding: no heading, only the sources that were found. */
  compact?: boolean;
  /** Called after an import finishes (not after a preview). */
  onImported?: (result: AgentImportResult) => void;
}

function shortHome(home: string): string {
  return home.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

function ItemRow({
  item,
  checked,
  onToggle,
}: {
  item: AgentImportItemResult;
  checked?: boolean;
  onToggle?: () => void;
}) {
  const { t } = useTranslation();
  const selectable = item.status === "ready" && onToggle;
  const note = item.reason ? localizeImportReason(t, item.reason) : item.detail;
  const statusKey = STATUS_KEY[item.status];
  return (
    <li className={`agent-import-item agent-import-item--${item.status}`}>
      {selectable ? (
        <input
          type="checkbox"
          className="agent-import-check"
          checked={checked}
          onChange={onToggle}
          aria-label={t("agentImport.importAriaLabel", { label: item.label })}
        />
      ) : (
        <span className="agent-import-status">{statusKey ? t(statusKey) : ""}</span>
      )}
      <span className="agent-import-label">{item.label}</span>
      {note && <span className="agent-import-note">{note}</span>}
    </li>
  );
}

export function AgentImportPanel({ workspaceId, compact, onImported }: AgentImportPanelProps) {
  const { t, language } = useTranslation();
  const [detections, setDetections] = useState<AgentImportDetection[] | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [source, setSource] = useState<AgentImportSource | null>(null);
  const [withSecrets, setWithSecrets] = useState(false);
  const [targetWorkspaceId, setTargetWorkspaceId] = useState(
    workspaceId && !isTempWorkspaceId(workspaceId) ? workspaceId : "",
  );
  const [preview, setPreview] = useState<AgentImportResult | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<AgentImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [found, list] = await Promise.all([
          window.electronAPI.detectAgentImports(),
          window.electronAPI.listWorkspaces().catch(() => [] as Workspace[]),
        ]);
        if (cancelled) return;
        setDetections(found);
        setWorkspaces(
          list.filter((workspace) => !workspace.isTemp && !isTempWorkspaceId(workspace.id)),
        );
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const runPreview = useCallback(
    async (next: { source: AgentImportSource; withSecrets: boolean; workspaceId: string }) => {
      setBusy(true);
      setError(null);
      setResult(null);
      try {
        const dryRun = await window.electronAPI.applyAgentImport({
          source: next.source,
          withSecrets: next.withSecrets,
          ...(next.workspaceId ? { workspaceId: next.workspaceId } : {}),
          dryRun: true,
        });
        setPreview(dryRun);
        setExcluded(new Set());
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  const choose = (next: AgentImportSource) => {
    setSource(next);
    void runPreview({ source: next, withSecrets, workspaceId: targetWorkspaceId });
  };

  const changeOptions = (change: { withSecrets?: boolean; workspaceId?: string }) => {
    const nextSecrets = change.withSecrets ?? withSecrets;
    const nextWorkspace = change.workspaceId ?? targetWorkspaceId;
    setWithSecrets(nextSecrets);
    setTargetWorkspaceId(nextWorkspace);
    if (source) void runPreview({ source, withSecrets: nextSecrets, workspaceId: nextWorkspace });
  };

  const ready = useMemo(
    () => preview?.items.filter((item) => item.status === "ready") ?? [],
    [preview],
  );
  const notReady = useMemo(
    () => preview?.items.filter((item) => item.status !== "ready") ?? [],
    [preview],
  );
  const selectedCount = ready.filter((item) => !excluded.has(item.id)).length;

  const toggle = (id: string) =>
    setExcluded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const runImport = async () => {
    if (!source) return;
    setBusy(true);
    setError(null);
    try {
      const applied = await window.electronAPI.applyAgentImport({
        source,
        withSecrets,
        ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
        excludeItemIds: [...excluded],
      });
      setResult(applied);
      setPreview(null);
      onImported?.(applied);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const found = detections?.filter((entry) => entry.found) ?? [];
  const listed = compact ? found : (detections ?? []);

  return (
    <div className={`agent-import${compact ? " agent-import--compact" : ""}`} lang={language}>
      {!compact && (
        <div className="settings-section">
          <h3>{t("agentImport.heading")}</h3>
          <p className="settings-description">{t("agentImport.description")}</p>
        </div>
      )}

      {detections === null && !error && (
        <div className="settings-loading">{t("agentImport.loading")}</div>
      )}

      {detections !== null && listed.length === 0 && (
        <p className="settings-description">{t("agentImport.empty")}</p>
      )}

      {listed.length > 0 && !result && (
        <ul className="agent-import-sources">
          {listed.map((entry) => (
            <li key={entry.source} className="agent-import-source">
              <span className="agent-import-source-name">{SOURCE_NAMES[entry.source]}</span>
              <span className="agent-import-source-home">
                {entry.found ? shortHome(entry.home) : t("agentImport.notFound")}
              </span>
              <button
                type="button"
                className={source === entry.source ? "button-primary" : "button-secondary"}
                disabled={!entry.found || busy}
                onClick={() => choose(entry.source)}
              >
                {source === entry.source ? t("agentImport.previewing") : t("agentImport.preview")}
              </button>
            </li>
          ))}
        </ul>
      )}

      {preview && source && (
        <div className="agent-import-preview">
          <div className="agent-import-options">
            <label className="agent-import-option">
              <input
                type="checkbox"
                checked={withSecrets}
                disabled={busy}
                onChange={(event) => changeOptions({ withSecrets: event.target.checked })}
              />
              <span>{t("agentImport.includeSecrets")}</span>
            </label>
            <label className="agent-import-option">
              <span>{t("agentImport.workspaceLabel")}</span>
              <select
                value={targetWorkspaceId}
                disabled={busy}
                onChange={(event) => changeOptions({ workspaceId: event.target.value })}
              >
                <option value="">{t("agentImport.workspaceNone")}</option>
                {workspaces.map((workspace) => (
                  <option key={workspace.id} value={workspace.id}>
                    {workspace.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="agent-import-hint">{t("agentImport.hint")}</p>

          {ready.length > 0 ? (
            <ul className="agent-import-list agent-import-list--select">
              {ready.map((item) => (
                <ItemRow
                  key={item.id}
                  item={item}
                  checked={!excluded.has(item.id)}
                  onToggle={() => toggle(item.id)}
                />
              ))}
            </ul>
          ) : (
            <p className="settings-description">{t("agentImport.nothingImportable")}</p>
          )}

          {notReady.length > 0 && (
            <details className="agent-import-skipped">
              <summary>{t("agentImport.notImportedSummary", { count: notReady.length })}</summary>
              <ul className="agent-import-list">
                {notReady.map((item) => (
                  <ItemRow key={item.id} item={item} />
                ))}
              </ul>
            </details>
          )}

          <div className="update-actions">
            <button
              type="button"
              className="button-primary"
              disabled={busy || selectedCount === 0}
              onClick={() => void runImport()}
            >
              {busy
                ? t("agentImport.working")
                : t(
                    selectedCount === 1
                      ? "agentImport.importButton.one"
                      : "agentImport.importButton.many",
                    { count: selectedCount },
                  )}
            </button>
            <button
              type="button"
              className="button-secondary"
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setSource(null);
              }}
            >
              {t("agentImport.cancel")}
            </button>
          </div>
        </div>
      )}

      {result && (
        <div className="agent-import-result">
          <p className="settings-description">
            {result.failed > 0
              ? t("agentImport.resultSummaryWithFailed", {
                  imported: result.imported,
                  source: SOURCE_NAMES[result.source],
                  failed: result.failed,
                })
              : t("agentImport.resultSummary", {
                  imported: result.imported,
                  source: SOURCE_NAMES[result.source],
                })}
          </p>
          <ul className="agent-import-list">
            {importResultItems(result.items).map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
          {!compact && (
            <div className="update-actions">
              <button
                type="button"
                className="button-secondary"
                onClick={() => {
                  setResult(null);
                  setSource(null);
                }}
              >
                {t("agentImport.done")}
              </button>
            </div>
          )}
        </div>
      )}

      {error && <div className="settings-error">{error}</div>}
    </div>
  );
}

export default AgentImportPanel;
