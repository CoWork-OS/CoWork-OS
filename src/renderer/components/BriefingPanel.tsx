import React, { useState, useEffect, useCallback } from "react";
import {
  Sun,
  CheckCircle,
  Clock,
  Brain,
  Lightbulb,
  AlertTriangle,
  Calendar,
  RefreshCw,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import type { CatalogStringKey, Translator } from "../i18n/catalog";
import { useTranslation } from "../i18n/useTranslation";
import type { Workspace } from "../../shared/types";

interface BriefingSection {
  type: string;
  title: string;
  items: BriefingItem[];
  enabled: boolean;
}

interface BriefingItem {
  label: string;
  detail?: string;
  status?: "success" | "warning" | "error" | "info" | "pending";
  meta?: Record<string, unknown>;
}

interface Briefing {
  id: string;
  workspaceId: string;
  generatedAt: number;
  sections: BriefingSection[];
}

const ALL_WORKSPACES_ID = "__all__";

/**
 * Section titles emitted by src/electron/briefing/DailyBriefingService.ts for the seven known
 * section types stay English on the wire; the renderer maps the known titles to catalog keys and
 * falls back to the literal title for anything else.
 */
const SECTION_TITLE_KEYS: Readonly<Record<string, CatalogStringKey>> = {
  "Executive Summary": "settings.briefing.section.executiveSummary",
  "Durable Changes": "settings.briefing.section.durableChanges",
  "Recommended Next Actions": "settings.briefing.section.recommendedNextActions",
  Priorities: "settings.briefing.section.priorities",
  "Strategic Priorities": "settings.briefing.section.strategicPriorities",
  "Upcoming Scheduled Jobs": "settings.briefing.section.upcomingScheduledJobs",
  "Open Loops": "settings.briefing.section.openLoops",
  "Awareness Digest": "settings.briefing.section.awarenessDigest",
  "Needs Attention Today": "settings.briefing.section.needsAttentionToday",
  "Inbox Summary": "settings.briefing.section.inboxSummary",
  "Agent Evolution": "settings.briefing.section.agentEvolution",
};

/** Localizes a known briefing section title; unknown titles stay literal. */
export function briefingSectionTitle(t: Translator, title: string): string {
  return Object.hasOwn(SECTION_TITLE_KEYS, title) ? t(SECTION_TITLE_KEYS[title]) : title;
}

const SECTION_ICONS: Record<string, React.ReactNode> = {
  task_summary: <CheckCircle size={14} />,
  memory_highlights: <Brain size={14} />,
  active_suggestions: <Lightbulb size={14} />,
  priority_review: <AlertTriangle size={14} />,
  upcoming_jobs: <Calendar size={14} />,
  open_loops: <Clock size={14} />,
  awareness_digest: <Sun size={14} />,
};

const STATUS_COLORS: Record<string, string> = {
  success: "#22c55e",
  warning: "#f59e0b",
  error: "#ef4444",
  info: "#3b82f6",
  pending: "#6b7280",
};

function StatusDot({ status }: { status?: string }) {
  const color = STATUS_COLORS[status || "info"] || STATUS_COLORS.info;
  return (
    <span
      style={{
        display: "inline-block",
        width: 6,
        height: 6,
        borderRadius: "50%",
        background: color,
        marginRight: 6,
        flexShrink: 0,
      }}
    />
  );
}

export const BriefingPanel: React.FC<{ workspaceId?: string }> = ({ workspaceId }) => {
  const { t, language } = useTranslation();
  const [briefing, setBriefing] = useState<Briefing | null>(null);
  const [loading, setLoading] = useState(false);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>(ALL_WORKSPACES_ID);
  const [workspacesLoading, setWorkspacesLoading] = useState(true);

  const loadWorkspaces = useCallback(async () => {
    try {
      setWorkspacesLoading(true);
      const loaded = await (window as Any).electronAPI.listWorkspaces();
      const nonTemp: Workspace[] = (loaded || []).filter(
        (workspace: Workspace) => !workspace.id.startsWith("__temp_workspace__"),
      );
      setWorkspaces(nonTemp);
      setSelectedWorkspaceId((prev) => {
        if (prev === ALL_WORKSPACES_ID) return ALL_WORKSPACES_ID;
        if (prev && nonTemp.some((workspace) => workspace.id === prev)) return prev;
        if (workspaceId && nonTemp.some((workspace) => workspace.id === workspaceId)) {
          return workspaceId;
        }
        return ALL_WORKSPACES_ID;
      });
    } catch {
      setWorkspaces([]);
    } finally {
      setWorkspacesLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    void loadWorkspaces();
  }, [loadWorkspaces]);

  const effectiveWorkspaceId = selectedWorkspaceId;

  const loadBriefing = useCallback(async () => {
    if (!effectiveWorkspaceId) return;
    try {
      const latest = await (window as Any).electronAPI.getLatestBriefing(effectiveWorkspaceId);
      if (latest) {
        setBriefing(latest);
        // Auto-expand all sections
        setExpandedSections(new Set(latest.sections.map((s: BriefingSection) => s.type)));
      }
    } catch {
      // Not available yet
    }
  }, [effectiveWorkspaceId]);

  useEffect(() => {
    loadBriefing();
  }, [loadBriefing]);

  const generateBriefing = async () => {
    if (!effectiveWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const result = await (window as Any).electronAPI.generateDailyBriefing?.(
        effectiveWorkspaceId,
      );
      if (result) {
        setBriefing(result);
        setExpandedSections(new Set(result.sections.map((s: BriefingSection) => s.type)));
      }
    } catch (e: Any) {
      setError(e?.message || t("settings.briefing.generateError"));
    } finally {
      setLoading(false);
    }
  };

  const toggleSection = (type: string) => {
    setExpandedSections((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column" }} lang={language}>
      {/* Header */}
      <div
        style={{
          paddingBottom: 12,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sun size={16} style={{ color: "var(--color-accent)" }} />
          <span style={{ fontSize: 15, fontWeight: 600, color: "var(--color-text)" }}>
            {t("settings.briefing.heading")}
          </span>
        </div>
        <button
          className="settings-button small primary"
          onClick={generateBriefing}
          disabled={loading || !effectiveWorkspaceId}
        >
          <RefreshCw size={12} className={loading ? "spinning" : ""} />
          {loading ? t("settings.briefing.generating") : t("settings.briefing.generateNow")}
        </button>
      </div>

      <div style={{ paddingTop: 10, maxWidth: 320 }}>
        <label
          style={{
            display: "block",
            marginBottom: 4,
            fontSize: 11,
            color: "var(--color-text-secondary)",
          }}
        >
          {t("settings.briefing.workspaceLabel")}
        </label>
        {workspacesLoading ? (
          <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {t("settings.briefing.loadingWorkspaces")}
          </div>
        ) : workspaces.length > 0 ? (
          <select
            value={effectiveWorkspaceId}
            onChange={(event) => setSelectedWorkspaceId(event.target.value)}
            className="settings-select briefing-workspace-select"
          >
            <option value={ALL_WORKSPACES_ID}>{t("settings.briefing.allWorkspaces")}</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>
        ) : (
          <div style={{ fontSize: 12, color: "var(--color-text-muted)" }}>
            {t("settings.briefing.noWorkspace")}
          </div>
        )}
      </div>

      {/* Content */}
      <div style={{ padding: "8px 0" }}>
        {error && (
          <div
            style={{
              margin: "8px 0",
              padding: "8px 12px",
              borderRadius: 6,
              background: "rgba(239, 68, 68, 0.1)",
              color: "var(--color-error)",
              fontSize: 12,
            }}
          >
            {error}
          </div>
        )}

        {!briefing && !loading && (
          <div
            style={{
              textAlign: "center",
              padding: 32,
              color: "var(--color-text-secondary)",
              fontSize: 13,
            }}
          >
            <Sun
              size={32}
              style={{ opacity: 0.4, marginBottom: 12, color: "var(--color-text-muted)" }}
            />
            <div style={{ color: "var(--color-text)" }}>{t("settings.briefing.emptyTitle")}</div>
            <div style={{ fontSize: 11, marginTop: 4, color: "var(--color-text-muted)" }}>
              {effectiveWorkspaceId
                ? t("settings.briefing.emptyHintGenerate")
                : t("settings.briefing.emptyHintSelect")}
            </div>
          </div>
        )}

        {briefing && (
          <>
            <div
              style={{
                padding: "4px 0 8px",
                fontSize: 11,
                color: "var(--color-text-muted)",
              }}
            >
              {t("settings.briefing.generatedAt", {
                date: new Date(briefing.generatedAt).toLocaleString(language),
              })}
            </div>

            {/* Sections with nothing in them are left out of a briefing, so it can be empty. */}
            {!briefing.sections.some((section) => section.enabled !== false) && (
              <div className="briefing-empty">{t("settings.briefing.nothingLast24h")}</div>
            )}

            {briefing.sections
              .filter((s) => s.enabled !== false)
              .map((section) => (
                <div key={section.type} style={{ marginBottom: 2 }}>
                  {/* Section header */}
                  <button
                    onClick={() => toggleSection(section.type)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      width: "100%",
                      padding: "6px 0",
                      border: "none",
                      background: "none",
                      color: "var(--color-text)",
                      cursor: "pointer",
                      fontSize: 13,
                      fontWeight: 500,
                      textAlign: "left",
                    }}
                  >
                    {expandedSections.has(section.type) ? (
                      <ChevronDown size={12} />
                    ) : (
                      <ChevronRight size={12} />
                    )}
                    {SECTION_ICONS[section.type] || <Sun size={14} />}
                    {briefingSectionTitle(t, section.title)}
                    <span
                      style={{
                        marginLeft: "auto",
                        fontSize: 11,
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {section.items.length}
                    </span>
                  </button>

                  {/* Section items */}
                  {expandedSections.has(section.type) && (
                    <div style={{ padding: "0 0 8px 20px" }}>
                      {section.items.length === 0 ? (
                        <div
                          style={{
                            fontSize: 12,
                            color: "var(--color-text-muted)",
                            fontStyle: "italic",
                          }}
                        >
                          {t("settings.briefing.nothingToReport")}
                        </div>
                      ) : (
                        section.items.map((item, idx) => (
                          <div
                            key={idx}
                            style={{
                              display: "flex",
                              alignItems: "flex-start",
                              gap: 4,
                              padding: "3px 0",
                              fontSize: 12,
                              color: "var(--color-text-secondary)",
                            }}
                          >
                            <StatusDot status={item.status} />
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ color: "var(--color-text)" }}>{item.label}</div>
                              {item.detail && (
                                <div
                                  style={{
                                    fontSize: 11,
                                    color: "var(--color-text-muted)",
                                    marginTop: 1,
                                  }}
                                >
                                  {item.detail}
                                </div>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  );
};
