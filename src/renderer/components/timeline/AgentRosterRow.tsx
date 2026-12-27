/**
 * AgentRosterRow
 *
 * One compact transcript line for a burst of sub-agents: a cluster of bot
 * mascots followed by "Anansi, Ares and 2 more started working" (or
 * "… finished" / "… failed" / "… stopped"). Expandable rows reveal whatever
 * the caller passes as children — usually one line per agent.
 */

import type { ReactNode } from "react";
import { AgentGlyph, type AgentGlyphState } from "../AgentGlyph";
import type { AgentGlyphSpec } from "../../utils/agent-glyphs";
import type { CatalogStringKey } from "../../i18n/catalog";
import { useTranslation } from "../../i18n/useTranslation";
import { stripAgentRoleSuffix, type AgentRosterState } from "../../../shared/subagent-presentation";

const ROSTER_STATE_KEYS: Record<AgentRosterState, CatalogStringKey> = {
  working: "conversationFlow.agentRoster.working",
  finished: "conversationFlow.agentRoster.finished",
  review: "conversationFlow.agentRoster.review",
  failed: "conversationFlow.agentRoster.failed",
  stopped: "conversationFlow.agentRoster.stopped",
};

export interface AgentRosterEntry {
  id: string;
  name: string;
  glyph: AgentGlyphSpec;
  /** Drives the mascot's face: working, done (happy) or failed. */
  state?: AgentGlyphState;
}

interface AgentRosterRowProps {
  agents: AgentRosterEntry[];
  state: AgentRosterState;
  expandable?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  children?: ReactNode;
}

/** Glyphs stay readable up to five; beyond that the count carries the rest. */
const MAX_VISIBLE_GLYPHS = 5;

export function AgentRosterRow({
  agents,
  state,
  expandable = false,
  expanded = false,
  onToggle,
  children,
}: AgentRosterRowProps) {
  const { language, t } = useTranslation();
  if (agents.length === 0) return null;

  const names = agents
    .map((agent) => stripAgentRoleSuffix(agent.name).replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const maxNamed = 2;
  let list: string;
  if (names.length === 0) {
    list = t("conversationFlow.agentRoster.agentsFallback");
  } else if (names.length <= maxNamed) {
    list =
      names.length === 1
        ? names[0]
        : language === "es-ES"
          ? new Intl.ListFormat(language, { style: "long", type: "conjunction" }).format(names)
          : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  } else {
    const leading = names.slice(0, maxNamed);
    const remaining = names.length - maxNamed;
    const leadingText =
      language === "es-ES"
        ? new Intl.ListFormat(language, { style: "long", type: "conjunction" }).format(leading)
        : leading.join(", ");
    list = `${leadingText} ${t("conversationFlow.agentRoster.andMore", { count: remaining })}`;
  }
  const rosterLine = `${list} ${t(ROSTER_STATE_KEYS[state] ?? ROSTER_STATE_KEYS.working)}`;
  const visibleGlyphs = agents.slice(0, MAX_VISIBLE_GLYPHS);

  const content = (
    <>
      <span className="agent-roster-glyphs" aria-hidden="true">
        {visibleGlyphs.map((agent) => (
          <AgentGlyph key={agent.id} glyph={agent.glyph} size={16} state={agent.state} />
        ))}
      </span>
      <span className="agent-roster-text">{rosterLine}</span>
      {expandable && (
        <svg
          className={`agent-roster-chevron ${expanded ? "expanded" : ""}`}
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      )}
    </>
  );

  return (
    <div className={`agent-roster agent-roster-${state}${expanded ? " expanded" : ""}`}>
      {expandable ? (
        <button
          type="button"
          className="agent-roster-row expandable"
          onClick={onToggle}
          aria-expanded={expanded}
        >
          {content}
        </button>
      ) : (
        <div className="agent-roster-row">{content}</div>
      )}
      {expandable && expanded && children ? (
        <div className="agent-roster-details">{children}</div>
      ) : null}
    </div>
  );
}
