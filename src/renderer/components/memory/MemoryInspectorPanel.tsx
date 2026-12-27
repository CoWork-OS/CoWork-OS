import { useCallback, useEffect, useRef, useState } from "react";
import type {
  MemoryObservationBackfillStatus,
  MemoryObservationMetadata,
  MemoryObservationPrivacyState,
  MemoryObservationSearchResult,
  MemoryObservationTimelineEntry,
} from "../../../shared/types";
import { translate, type CatalogStringKey } from "../../i18n/catalog";
import { getLanguage, type SupportedLanguage } from "../../i18n/index";
import { useTranslation } from "../../i18n/useTranslation";
import { hasHostMethod } from "../../host/browser-capabilities";
import { SettingsBadge, SettingsRow } from "./SettingsRow";

function formatTimestamp(
  timestamp: number | undefined,
  language: SupportedLanguage,
): string | null {
  if (!timestamp) return null;
  try {
    return new Date(timestamp).toLocaleString(language);
  } catch {
    return null;
  }
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

const PRIVACY_KEYS: Record<MemoryObservationPrivacyState | "all", CatalogStringKey> = {
  all: "settings.memory.inspector.privacy.all",
  normal: "settings.memory.inspector.privacy.normal",
  private: "settings.memory.inspector.privacy.private",
  redacted: "settings.memory.inspector.privacy.redacted",
  suppressed: "settings.memory.inspector.privacy.suppressed",
};

function privacyLabel(
  state: MemoryObservationPrivacyState | "all",
  language: SupportedLanguage,
): string {
  const key = PRIVACY_KEYS[state];
  return key ? translate(language, key) : state;
}

/** The observation metadata status: processed, failed and pending counts. */
export function backfillStatusLine(
  status: MemoryObservationBackfillStatus | null,
  language: SupportedLanguage = "en",
): string {
  if (!status) return translate(language, "settings.memory.inspector.metadataUnavailable");
  return translate(language, "settings.memory.inspector.backfillStatus", {
    processed: status.processed,
    total: status.total,
    failed: status.failed,
    pending: status.pending,
  });
}

/**
 * Advanced → Inspector: search the structured observations of the workspace's memories,
 * inspect their provenance and timeline, and edit, hide, redact, delete or promote them.
 */
export function MemoryInspectorPanel({
  workspaceId,
  canDelete,
  onError,
  onNotice,
  onPromoted,
}: {
  workspaceId: string;
  canDelete: boolean;
  onError: (message: string) => void;
  onNotice: (message: string) => void;
  /** A memory was promoted to workspace knowledge (the prompt preview changed). */
  onPromoted?: () => void;
}) {
  const { t, language } = useTranslation();
  const [query, setQuery] = useState("");
  const [privacy, setPrivacy] = useState<"all" | MemoryObservationPrivacyState>("all");
  const [results, setResults] = useState<MemoryObservationSearchResult[]>([]);
  const [timeline, setTimeline] = useState<MemoryObservationTimelineEntry[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [selected, setSelected] = useState<MemoryObservationMetadata | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNarrative, setEditNarrative] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backfill, setBackfill] = useState<MemoryObservationBackfillStatus | null>(null);
  const alive = useRef(true);
  const searchGeneration = useRef(0);
  const detailGeneration = useRef(0);
  const selectedIdRef = useRef("");
  selectedIdRef.current = selectedId;
  const canPromote = hasHostMethod("promoteMemoryObservation");
  const callbacks = useRef({ onError, onNotice, onPromoted });
  callbacks.current = { onError, onNotice, onPromoted };

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const fail = useCallback((error: unknown, fallbackKey: CatalogStringKey) => {
    if (alive.current) {
      callbacks.current.onError(errorText(error, translate(getLanguage(), fallbackKey)));
    }
  }, []);

  const refreshBackfill = useCallback(async () => {
    try {
      const status = await window.electronAPI.getMemoryObservationBackfillStatus();
      if (alive.current) setBackfill(status);
    } catch {
      // The status line says it is unavailable.
    }
  }, []);

  const loadObservation = useCallback(
    async (memoryId: string) => {
      if (!memoryId) return;
      const current = ++detailGeneration.current;
      const isCurrent = () => alive.current && current === detailGeneration.current;
      try {
        setSelectedId(memoryId);
        const [details, entries] = await Promise.all([
          window.electronAPI.getMemoryObservationDetails({ workspaceId, ids: [memoryId] }),
          window.electronAPI.getMemoryObservationTimeline({ workspaceId, memoryId, windowSize: 4 }),
        ]);
        if (!isCurrent()) return;
        setSelected(details[0] || null);
        setEditTitle(details[0]?.title || "");
        setEditNarrative(details[0]?.narrative || "");
        setTimeline(entries);
      } catch (error) {
        if (isCurrent()) fail(error, "settings.memory.inspector.loadObservationFailed");
      }
    },
    [workspaceId, fail],
  );

  const search = useCallback(
    async (searchQuery: string, privacyState: "all" | MemoryObservationPrivacyState) => {
      const current = ++searchGeneration.current;
      const isCurrent = () => alive.current && current === searchGeneration.current;
      try {
        setLoading(true);
        const found = await window.electronAPI.searchMemoryObservations({
          workspaceId,
          query: searchQuery.trim(),
          limit: 30,
          privacyStates: privacyState === "all" ? undefined : [privacyState],
        });
        if (!isCurrent()) return;
        setResults(found);
        const nextId = found.some((result) => result.memoryId === selectedIdRef.current)
          ? selectedIdRef.current
          : found[0]?.memoryId || "";
        if (nextId) {
          await loadObservation(nextId);
        } else {
          setSelected(null);
          setTimeline([]);
        }
      } catch (error) {
        if (isCurrent()) fail(error, "settings.memory.inspector.searchFailed");
      } finally {
        if (isCurrent()) setLoading(false);
      }
    },
    [workspaceId, loadObservation, fail],
  );

  // Loaded once per workspace (the panel is keyed by it); later searches are explicit.
  useEffect(() => {
    void refreshBackfill();
    void search("", "all");
  }, [refreshBackfill, search]);

  const runBusy = async (action: () => Promise<void>, fallbackKey: CatalogStringKey) => {
    try {
      setBusy(true);
      await action();
    } catch (error) {
      fail(error, fallbackKey);
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const reloadSelected = async (memoryId: string) => {
    await loadObservation(memoryId);
    await search(query, privacy);
  };

  const updatePrivacy = (privacyState: MemoryObservationPrivacyState) => {
    if (!selected) return;
    void runBusy(async () => {
      await window.electronAPI.updateMemoryObservation({
        workspaceId,
        memoryId: selected.memoryId,
        patch: { privacyState },
      });
      await reloadSelected(selected.memoryId);
    }, "settings.memory.inspector.updateFailed");
  };

  const saveMetadata = () => {
    if (!selected) return;
    void runBusy(async () => {
      await window.electronAPI.updateMemoryObservation({
        workspaceId,
        memoryId: selected.memoryId,
        patch: {
          title: editTitle.trim() || selected.title,
          narrative: editNarrative.trim() || selected.narrative,
        },
      });
      await reloadSelected(selected.memoryId);
    }, "settings.memory.inspector.saveMetadataFailed");
  };

  const redact = () => {
    if (!selected) return;
    void runBusy(async () => {
      await window.electronAPI.redactMemoryObservation({
        workspaceId,
        memoryId: selected.memoryId,
      });
      await reloadSelected(selected.memoryId);
    }, "settings.memory.inspector.redactFailed");
  };

  const remove = () => {
    if (!selected) return;
    if (!window.confirm(translate(getLanguage(), "settings.memory.inspector.hideConfirm"))) return;
    void runBusy(async () => {
      await window.electronAPI.deleteMemoryObservation({
        workspaceId,
        memoryId: selected.memoryId,
      });
      if (!alive.current) return;
      setSelectedId("");
      setSelected(null);
      setTimeline([]);
      await search(query, privacy);
    }, "settings.memory.inspector.deleteFailed");
  };

  const promote = () => {
    if (!selected) return;
    void runBusy(async () => {
      const result = await window.electronAPI.promoteMemoryObservation({
        workspaceId,
        memoryId: selected.memoryId,
        target: "workspace",
        kind: "project_fact",
      });
      if (!result.success)
        throw new Error(
          result.error || translate(getLanguage(), "settings.memory.inspector.promoteNoApply"),
        );
      if (!alive.current) return;
      callbacks.current.onNotice(
        result.staged
          ? translate(getLanguage(), "settings.memory.inspector.promoteStaged")
          : translate(getLanguage(), "settings.memory.inspector.promoteDone"),
      );
      callbacks.current.onPromoted?.();
    }, "settings.memory.inspector.promoteFailed");
  };

  const rebuild = () =>
    void runBusy(async () => {
      const status = await window.electronAPI.rebuildMemoryObservationMetadata({ force: true });
      if (alive.current) setBackfill(status);
      await search(query, privacy);
    }, "settings.memory.inspector.rebuildFailed");

  return (
    <div className="memory-inspector-panel" lang={language}>
      <SettingsRow
        label={
          <>
            {t("settings.memory.inspector.observationMetadata")}{" "}
            <SettingsBadge tone={backfill?.running ? "warning" : "success"}>
              {backfill?.running
                ? t("settings.memory.inspector.backfilling")
                : t("settings.memory.common.ready")}
            </SettingsBadge>
          </>
        }
        hint={backfillStatusLine(backfill, language)}
      >
        <button
          type="button"
          className="settings-button"
          disabled={busy}
          onClick={() => void refreshBackfill()}
        >
          {t("settings.memory.inspector.refreshStatus")}
        </button>
        <button type="button" className="settings-button" disabled={busy} onClick={rebuild}>
          {t("settings.memory.inspector.rebuildAll")}
        </button>
      </SettingsRow>

      <div className="memory-inspector-shell">
        <div className="memory-inspector-search">
          <input
            className="settings-input"
            aria-label={t("settings.memory.inspector.searchAria")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void search(query, privacy);
            }}
            placeholder={t("settings.memory.inspector.searchPlaceholder")}
          />
          <select
            className="settings-select"
            aria-label={t("settings.memory.inspector.privacyAria")}
            value={privacy}
            onChange={(event) =>
              setPrivacy(event.target.value as "all" | MemoryObservationPrivacyState)
            }
          >
            <option value="all">{privacyLabel("all", language)}</option>
            <option value="normal">{privacyLabel("normal", language)}</option>
            <option value="private">{privacyLabel("private", language)}</option>
            <option value="redacted">{privacyLabel("redacted", language)}</option>
            <option value="suppressed">{privacyLabel("suppressed", language)}</option>
          </select>
          <button
            type="button"
            className="settings-button"
            disabled={loading}
            onClick={() => void search(query, privacy)}
          >
            {loading
              ? t("settings.memory.inspector.searching")
              : t("settings.memory.inspector.search")}
          </button>
        </div>

        <div className="memory-inspector-layout">
          <div className="memory-hub-column memory-inspector-results">
            {results.length === 0 ? (
              <div className="settings-empty">{t("settings.memory.inspector.noResults")}</div>
            ) : (
              results.map((result) => (
                <button
                  type="button"
                  key={result.memoryId}
                  className={`settings-card memory-observation-result${
                    selectedId === result.memoryId ? " is-selected" : ""
                  }`}
                  onClick={() => void loadObservation(result.memoryId)}
                >
                  <div className="memory-hub-row memory-inspector-item-header">
                    <div className="memory-hub-primary-label memory-inspector-title">
                      {result.title}
                    </div>
                    <SettingsBadge tone={result.privacyState === "normal" ? "neutral" : "warning"}>
                      {privacyLabel(result.privacyState, language)}
                    </SettingsBadge>
                  </div>
                  <div className="memory-hub-caption">
                    {t("settings.memory.inspector.resultMeta", {
                      source: result.sourceLabel,
                      type: result.observationType,
                      date:
                        formatTimestamp(result.createdAt, language) ||
                        t("settings.memory.common.unknownDate"),
                      tokens: result.estimatedDetailTokens,
                    })}
                  </div>
                  <div className="memory-hub-text-block-primary memory-inspector-snippet">
                    {result.snippet}
                  </div>
                  {result.concepts.length > 0 && (
                    <div className="memory-hub-chip-row memory-inspector-chip-row">
                      {result.concepts.slice(0, 4).map((concept) => (
                        <SettingsBadge key={concept} tone="neutral">
                          {concept}
                        </SettingsBadge>
                      ))}
                    </div>
                  )}
                </button>
              ))
            )}
          </div>

          <div className="memory-observation-detail">
            {selected ? (
              <>
                <div className="memory-hub-row memory-inspector-item-header">
                  <div className="memory-inspector-detail-heading">
                    <div className="memory-hub-section-title memory-inspector-detail-title">
                      {selected.title}
                    </div>
                    <div className="memory-hub-caption">
                      {t("settings.memory.inspector.detailMeta", {
                        origin: selected.origin,
                        type: selected.observationType,
                        date:
                          formatTimestamp(selected.memoryCreatedAt, language) ||
                          t("settings.memory.common.unknownDate"),
                      })}
                    </div>
                  </div>
                  <SettingsBadge tone={selected.privacyState === "normal" ? "success" : "warning"}>
                    {privacyLabel(selected.privacyState, language)}
                  </SettingsBadge>
                </div>
                <div className="memory-hub-top-gap">
                  <input
                    className="settings-input"
                    aria-label={t("settings.memory.inspector.observationTitle")}
                    value={editTitle}
                    onChange={(event) => setEditTitle(event.target.value)}
                    placeholder={t("settings.memory.inspector.observationTitle")}
                  />
                  <textarea
                    className="settings-textarea memory-hub-top-gap memory-inspector-textarea"
                    aria-label={t("settings.memory.inspector.observationNarrative")}
                    rows={4}
                    value={editNarrative}
                    onChange={(event) => setEditNarrative(event.target.value)}
                    placeholder={t("settings.memory.inspector.observationNarrative")}
                  />
                  <div className="memory-hub-chip-row">
                    <button
                      type="button"
                      className="settings-button"
                      disabled={busy}
                      onClick={saveMetadata}
                    >
                      {t("settings.memory.inspector.saveMetadata")}
                    </button>
                  </div>
                </div>
                {selected.facts.length > 0 && (
                  <div className="memory-hub-top-gap">
                    <div className="memory-hub-primary-label">
                      {t("settings.memory.inspector.facts")}
                    </div>
                    <ul className="memory-hub-text-block-primary memory-inspector-facts">
                      {selected.facts.map((fact) => (
                        <li key={fact}>{fact}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <div className="memory-hub-chip-row">
                  <button
                    type="button"
                    className="settings-button"
                    disabled={busy || !canPromote}
                    title={
                      !canPromote ? t("settings.memory.inspector.promoteUnavailable") : undefined
                    }
                    onClick={promote}
                  >
                    {t("settings.memory.inspector.promote")}
                  </button>
                  <button
                    type="button"
                    className="settings-button"
                    disabled={busy}
                    onClick={() => updatePrivacy("private")}
                  >
                    {t("settings.memory.inspector.markPrivate")}
                  </button>
                  <button
                    type="button"
                    className="settings-button"
                    disabled={busy}
                    onClick={() => updatePrivacy("suppressed")}
                  >
                    {t("settings.memory.inspector.suppressRecall")}
                  </button>
                  <button
                    type="button"
                    className="settings-button"
                    disabled={busy}
                    onClick={redact}
                  >
                    {t("settings.memory.inspector.redact")}
                  </button>
                  <button
                    type="button"
                    className="settings-button settings-button-danger"
                    disabled={busy || !canDelete}
                    title={!canDelete ? t("settings.memory.common.deleteNotPermitted") : undefined}
                    onClick={remove}
                  >
                    {t("settings.memory.common.delete")}
                  </button>
                </div>

                <div className="memory-hub-top-gap">
                  <div className="memory-hub-primary-label">
                    {t("settings.memory.inspector.timeline")}
                  </div>
                  <div className="memory-hub-column">
                    {timeline.map((entry) => (
                      <div key={entry.memoryId} className="memory-inspector-timeline-card">
                        <div className="memory-hub-row memory-inspector-item-header">
                          <span className="memory-inspector-title">{entry.title}</span>
                          {entry.isAnchor && (
                            <SettingsBadge tone="success">
                              {t("settings.memory.inspector.anchor")}
                            </SettingsBadge>
                          )}
                        </div>
                        <div className="memory-hub-caption">
                          {t("settings.memory.inspector.timelineMeta", {
                            date:
                              formatTimestamp(entry.createdAt, language) ||
                              t("settings.memory.common.unknownDate"),
                            source: entry.sourceLabel,
                          })}
                        </div>
                        <div className="memory-hub-text-block-primary memory-inspector-snippet">
                          {entry.snippet}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className="settings-empty">
                {t("settings.memory.inspector.selectObservation")}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
