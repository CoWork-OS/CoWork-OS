import { sessionTitle } from "../../shared/session-title";
import type { Task } from "../../shared/types";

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
  options: { currentTaskId?: string | null; query: string; limit?: number },
): SessionMentionCandidate[] {
  const query = normalize(options.query);
  const limit = options.limit ?? 6;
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
      title: sessionTitle(task) || "Untitled session",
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
export function sessionMentionWhen(updatedAt: number, now = Date.now()): string {
  if (!updatedAt) return "";
  const day = (value: number) => new Date(value).toDateString();
  if (day(updatedAt) === day(now)) return "Today";
  if (day(updatedAt) === day(now - 86_400_000)) return "Yesterday";
  return new Date(updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
