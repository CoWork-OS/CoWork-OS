import type { Task } from "../../shared/types";
import type { SupportedLanguage } from "../i18n";
import { translate } from "../i18n/catalog";

export interface SessionMentionCandidate {
  id: string;
  title: string;
  updatedAt: number;
}

const normalize = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Sessions the @ menu offers: your top-level sessions as the sidebar lists them (no sub-agents,
 * bot conversations or panel runs), not this one, newest first; titles matching the typed
 * text, words starting with it ranked first.
 */
export function sessionMentionCandidates(
  tasks: readonly Task[],
  options: {
    currentTaskId?: string | null;
    query: string;
    limit?: number;
    language?: SupportedLanguage;
  },
): SessionMentionCandidate[] {
  const query = normalize(options.query);
  const limit = options.limit ?? 6;
  const language = options.language ?? "en";
  const candidates = tasks
    .filter(
      (task) =>
        !task.parentTaskId &&
        task.id !== options.currentTaskId &&
        task.source !== "managed_agent_panel" &&
        task.agentConfig?.botConversation !== true &&
        // A project run's record only lists the run; its tasks hold the work.
        !task.agentConfig?.workspaceProjectRun &&
        // A temporary session keeps nothing, so nothing points back at it.
        task.agentConfig?.temporary !== true &&
        !task.targetNodeId,
    )
    .map((task) => ({
      id: task.id,
      title: (task.title || "").trim() || translate(language, "commandMenu.untitledSession"),
      updatedAt: task.updatedAt ?? task.createdAt ?? 0,
    }));
  if (!query) return candidates.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
  const rank = (title: string): number => {
    const words = title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    if (normalize(title).startsWith(query)) return 0;
    if (words.some((word) => word.startsWith(query))) return 1;
    return normalize(title).includes(query) ? 2 : 3;
  };
  return candidates
    .map((candidate) => ({ candidate, score: rank(candidate.title) }))
    .filter(({ score }) => score < 3)
    .sort((a, b) => a.score - b.score || b.candidate.updatedAt - a.candidate.updatedAt)
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

/** "Today", "Yesterday" or a short date, for the menu's second line. */
export function sessionMentionWhen(
  updatedAt: number,
  now = Date.now(),
  language: SupportedLanguage = "en",
): string {
  if (!updatedAt) return "";
  const day = (value: number) => new Date(value).toDateString();
  if (day(updatedAt) === day(now)) return translate(language, "conversation.mentions.today");
  if (day(updatedAt) === day(now - 86_400_000)) {
    return translate(language, "conversation.mentions.yesterday");
  }
  return new Date(updatedAt).toLocaleDateString(language === "es-ES" ? language : undefined, {
    month: "short",
    day: "numeric",
  });
}
