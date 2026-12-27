import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { CatalogStringKey, Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import type { ProactiveSuggestion, Workspace } from "../../shared/types";

interface SuggestionsPanelProps {
  workspaceId?: string;
  onCreateTask?: (title: string, prompt: string) => void;
}

type SuggestionList = { workspaceId: string; suggestions: ProactiveSuggestion[] } & (
  | { status: "loading" | "refreshing" | "ready" }
  | { status: "error"; message: string }
);

const TYPE_LABEL_KEYS: Readonly<Record<string, CatalogStringKey>> = {
  follow_up: "settings.automationStudio.suggestions.type.follow_up",
  recurring_pattern: "settings.automationStudio.suggestions.type.recurring_pattern",
  goal_aligned: "settings.automationStudio.suggestions.type.goal_aligned",
  insight: "settings.automationStudio.suggestions.type.insight",
  reverse_prompt: "settings.automationStudio.suggestions.type.reverse_prompt",
};

const TYPE_COLORS: Record<string, string> = {
  follow_up: "#3b82f6",
  recurring_pattern: "#8b5cf6",
  goal_aligned: "#22c55e",
  insight: "#f59e0b",
  reverse_prompt: "#ec4899",
};

const ALL_WORKSPACES_ID = "__all__";

/** Localizes a known suggestion type label; unknown types stay literal. */
export function suggestionTypeLabel(t: Translator, type: string): string {
  return Object.hasOwn(TYPE_LABEL_KEYS, type) ? t(TYPE_LABEL_KEYS[type]) : type;
}

export function timeAgo(t: Translator, ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 60) {
    return t("settings.automationStudio.suggestions.time.minutesAgo", { count: mins });
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return t("settings.automationStudio.suggestions.time.hoursAgo", { count: hours });
  }
  const days = Math.floor(hours / 24);
  return t("settings.automationStudio.suggestions.time.daysAgo", { count: days });
}

function isValidWorkspaceId(id: string | undefined): id is string {
  return !!id && !id.startsWith("__temp_workspace__");
}

export function SuggestionsPanel({
  workspaceId: _initialWorkspaceId,
  onCreateTask,
}: SuggestionsPanelProps) {
  const { t, language } = useTranslation();
  const [list, setList] = useState<SuggestionList | null>(null);
  const requestId = useRef(0);
  const workspaceFieldId = useId();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(ALL_WORKSPACES_ID);
  const [workspacesLoading, setWorkspacesLoading] = useState(true);

  // Load workspaces on mount
  const loadWorkspaces = useCallback(async () => {
    try {
      setWorkspacesLoading(true);
      const loaded = await window.electronAPI.listWorkspaces();
      const nonTemp = loaded.filter((w) => !w.id.startsWith("__temp_workspace__"));
      setWorkspaces(nonTemp);
      setSelectedWorkspaceId((prev) => {
        if (prev === ALL_WORKSPACES_ID) return ALL_WORKSPACES_ID;
        if (prev && nonTemp.some((w) => w.id === prev)) return prev;
        return ALL_WORKSPACES_ID;
      });
    } catch {
      setWorkspaces([]);
    } finally {
      setWorkspacesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const workspaceId = selectedWorkspaceId;
  const isAllWorkspacesSelected = workspaceId === ALL_WORKSPACES_ID;
  const currentList = list?.workspaceId === workspaceId ? list : null;
  const suggestions = currentList?.suggestions ?? [];
  const loading = !currentList || currentList.status === "loading";
  const refreshing = currentList?.status === "refreshing";
  const error = currentList?.status === "error" ? currentList.message : null;
  const workspaceNameById = useMemo(() => {
    const names = new Map<string, string>();
    for (const workspace of workspaces) {
      names.set(workspace.id, workspace.name);
    }
    return names;
  }, [workspaces]);

  const load = useCallback(
    async (refresh = false) => {
      const request = ++requestId.current;
      setList((current) => ({
        workspaceId,
        status: refresh ? "refreshing" : "loading",
        suggestions: refresh && current?.workspaceId === workspaceId ? current.suggestions : [],
      }));
      try {
        let rows: ProactiveSuggestion[] = [];
        if (isAllWorkspacesSelected && workspaces.length > 0) {
          const workspaceIds = workspaces.map((workspace) => workspace.id);
          if (refresh) {
            await window.electronAPI.refreshSuggestionsForWorkspaces(workspaceIds);
          }
          const result = await window.electronAPI.listSuggestionsForWorkspaces(workspaceIds);
          rows = (result || [])
            .flatMap((entry) =>
              entry.suggestions.map((suggestion) => ({
                ...suggestion,
                workspaceId: suggestion.workspaceId || entry.workspaceId,
              })),
            )
            .sort((a, b) => {
              if (b.confidence !== a.confidence) return b.confidence - a.confidence;
              return b.createdAt - a.createdAt;
            });
        } else if (!isAllWorkspacesSelected && isValidWorkspaceId(workspaceId)) {
          if (refresh) {
            await window.electronAPI.refreshSuggestions(workspaceId);
          }
          rows = (await window.electronAPI.listSuggestions(workspaceId)) || [];
        }
        if (request === requestId.current) {
          setList({ workspaceId, status: "ready", suggestions: rows });
        }
      } catch (err: unknown) {
        if (request === requestId.current) {
          setList((current) => ({
            workspaceId,
            status: "error",
            message:
              err instanceof Error
                ? err.message
                : t("settings.automationStudio.suggestions.loadError"),
            suggestions: current?.workspaceId === workspaceId ? current.suggestions : [],
          }));
        }
      }
    },
    [isAllWorkspacesSelected, workspaceId, workspaces, t],
  );

  useEffect(() => {
    void load();
    return () => {
      requestId.current += 1;
    };
  }, [load]);

  const removeSuggestion = (id: string) => {
    setList((current) =>
      current
        ? {
            ...current,
            suggestions: current.suggestions.filter((suggestion) => suggestion.id !== id),
          }
        : current,
    );
  };

  const handleDismiss = async (id: string) => {
    const targetWorkspaceId =
      suggestions.find((suggestion) => suggestion.id === id)?.workspaceId || workspaceId;
    if (!isValidWorkspaceId(targetWorkspaceId)) return;
    try {
      await window.electronAPI.dismissSuggestion(targetWorkspaceId, id);
      removeSuggestion(id);
    } catch {
      // best-effort
    }
  };

  const handleSnooze = async (id: string) => {
    const targetWorkspaceId =
      suggestions.find((suggestion) => suggestion.id === id)?.workspaceId || workspaceId;
    if (!isValidWorkspaceId(targetWorkspaceId)) return;
    try {
      await window.electronAPI.snoozeSuggestion(
        targetWorkspaceId,
        id,
        Date.now() + 24 * 60 * 60 * 1000,
      );
      removeSuggestion(id);
    } catch {
      // best-effort
    }
  };

  const handleAct = async (suggestion: ProactiveSuggestion) => {
    const targetWorkspaceId = suggestion.workspaceId || workspaceId;
    if (!isValidWorkspaceId(targetWorkspaceId) || !suggestion.actionPrompt) return;
    try {
      const result = await window.electronAPI.actOnSuggestion(targetWorkspaceId, suggestion.id);
      if (result.actionPrompt && onCreateTask) {
        onCreateTask(suggestion.title, result.actionPrompt);
      }
      removeSuggestion(suggestion.id);
    } catch {
      // best-effort
    }
  };

  return (
    <div lang={language}>
      <div style={{ marginBottom: 16 }}>
        <h3 style={{ margin: 0, fontSize: 16, fontWeight: 600, color: "var(--color-text)" }}>
          {t("settings.automationStudio.suggestions.heading")}
        </h3>
        <p
          style={{
            margin: "4px 0 0",
            fontSize: 13,
            color: "var(--color-text-secondary)",
            lineHeight: 1.4,
          }}
        >
          {t("settings.automationStudio.suggestions.description")}
        </p>
      </div>

      {workspacesLoading ? (
        <div style={{ padding: 24, textAlign: "center", color: "var(--color-text-secondary)" }}>
          {t("settings.automationStudio.suggestions.loadingWorkspaces")}
        </div>
      ) : workspaces.length === 0 ? (
        <div style={{ padding: 24, color: "var(--color-text-secondary)" }}>
          {t("settings.automationStudio.suggestions.noWorkspaces")}
        </div>
      ) : (
        <>
          <div
            style={{
              display: "flex",
              alignItems: "end",
              gap: 12,
              marginBottom: 16,
              flexWrap: "wrap",
            }}
          >
            <div className="settings-form-group" style={{ marginBottom: 0, maxWidth: 260 }}>
              <label className="settings-label" htmlFor={workspaceFieldId}>
                {t("settings.automationStudio.suggestions.workspaceLabel")}
              </label>
              <select
                id={workspaceFieldId}
                value={selectedWorkspaceId}
                onChange={(e) => setSelectedWorkspaceId(e.target.value)}
                className="settings-select"
              >
                <option value={ALL_WORKSPACES_ID}>
                  {t("settings.automationStudio.suggestions.allWorkspaces")}
                </option>
                {workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void load(true)}
              disabled={loading || refreshing}
              style={{
                height: 38,
                padding: "0 14px",
                borderRadius: 999,
                border: "1px solid var(--color-border)",
                background: "var(--color-bg-secondary)",
                color: "var(--color-text)",
                fontSize: 12,
                fontWeight: 600,
                cursor: loading || refreshing ? "not-allowed" : "pointer",
                opacity: loading || refreshing ? 0.65 : 1,
              }}
            >
              {refreshing
                ? t("settings.automationStudio.suggestions.refreshing")
                : t("settings.automationStudio.suggestions.refresh")}
            </button>
          </div>

          {loading && (
            <div style={{ padding: 24, textAlign: "center", color: "var(--color-text-secondary)" }}>
              {t("settings.automationStudio.suggestions.loadingSuggestions")}
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: 12,
                borderRadius: 6,
                background: "rgba(239, 68, 68, 0.1)",
                color: "var(--color-error)",
                fontSize: 13,
                marginBottom: 12,
              }}
            >
              {error}
            </div>
          )}

          {!loading && !refreshing && !error && suggestions.length === 0 && (
            <div
              style={{
                padding: 24,
                fontSize: 13,
                color: "var(--color-text-secondary)",
                border: "1px dashed var(--color-border)",
                borderRadius: 8,
              }}
            >
              <div style={{ fontWeight: 600, color: "var(--color-text)", marginBottom: 8 }}>
                {t("settings.automationStudio.suggestions.emptyTitle")}
              </div>
              <div style={{ lineHeight: 1.6 }}>
                {t("settings.automationStudio.suggestions.emptyBody")}
              </div>
            </div>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {suggestions.map((s) => {
              const color = TYPE_COLORS[s.type] || "#6b7280";
              const label = suggestionTypeLabel(t, s.type);

              return (
                <div
                  key={s.id}
                  style={{
                    padding: 14,
                    borderRadius: 8,
                    border: "1px solid var(--color-border)",
                    background: "var(--color-bg-secondary)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      marginBottom: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span
                        style={{
                          display: "inline-block",
                          padding: "2px 8px",
                          borderRadius: 4,
                          fontSize: 11,
                          fontWeight: 600,
                          color: "#fff",
                          background: color,
                        }}
                      >
                        {label}
                      </span>
                      {isAllWorkspacesSelected && s.workspaceId && (
                        <span
                          style={{
                            fontSize: 11,
                            color: "var(--color-text-muted)",
                          }}
                        >
                          {workspaceNameById.get(s.workspaceId) ||
                            t("settings.automationStudio.suggestions.workspaceLabel")}
                        </span>
                      )}
                      <span
                        style={{
                          fontSize: 11,
                          color: "var(--color-text-muted)",
                        }}
                      >
                        {timeAgo(t, s.createdAt)}
                      </span>
                    </div>
                    <span
                      style={{
                        fontSize: 11,
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {t("settings.automationStudio.suggestions.confidence", {
                        pct: Math.round(s.confidence * 100),
                      })}
                    </span>
                  </div>

                  <div
                    style={{
                      fontSize: 14,
                      fontWeight: 500,
                      color: "var(--color-text)",
                      marginBottom: 4,
                    }}
                  >
                    {s.title}
                  </div>

                  <div
                    style={{
                      fontSize: 13,
                      color: "var(--color-text-secondary)",
                      lineHeight: 1.4,
                      marginBottom: 10,
                    }}
                  >
                    {s.description}
                  </div>

                  <div style={{ display: "flex", gap: 8 }}>
                    {s.actionPrompt && onCreateTask && (
                      <button
                        onClick={() => handleAct(s)}
                        style={{
                          padding: "5px 12px",
                          borderRadius: 5,
                          border: "none",
                          background: "var(--color-accent)",
                          color: "#fff",
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: "pointer",
                        }}
                      >
                        {t("settings.automationStudio.suggestions.doIt")}
                      </button>
                    )}
                    <button
                      onClick={() => handleSnooze(s.id)}
                      style={{
                        padding: "5px 12px",
                        borderRadius: 5,
                        border: "1px solid var(--color-border)",
                        background: "transparent",
                        color: "var(--color-text-secondary)",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {t("settings.automationStudio.suggestions.snooze")}
                    </button>
                    <button
                      onClick={() => handleDismiss(s.id)}
                      style={{
                        padding: "5px 12px",
                        borderRadius: 5,
                        border: "1px solid var(--color-border)",
                        background: "transparent",
                        color: "var(--color-text-secondary)",
                        fontSize: 12,
                        cursor: "pointer",
                      }}
                    >
                      {t("settings.automationStudio.suggestions.dismiss")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {suggestions.length > 0 && (
            <div
              style={{
                marginTop: 16,
                fontSize: 12,
                color: "var(--color-text-muted)",
                textAlign: "center",
              }}
            >
              {t("settings.automationStudio.suggestions.expireNotice")}
            </div>
          )}
        </>
      )}
    </div>
  );
}
