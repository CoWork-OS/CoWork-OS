import type { Task } from "../../shared/types";
import { getSidebarSessionActivity, withAttentionOverlay } from "./sidebar-session-state";
import type { SupportedLanguage } from "../i18n";
import { conversationCopy } from "../i18n/conversation";

export interface SessionHeaderStatus {
  /** The sidebar row's state word for this session, e.g. "Running" or "Approval needed". */
  state: { label: string; needsYou: boolean } | null;
  /** The subagent sessions this session started; null when it started none. */
  agents: { total: number; running: number } | null;
}

export interface SessionHeaderStatusInput {
  task: Task | undefined;
  /** The subagent sessions this session started (children with agent type "sub"). */
  childTasks: readonly Task[];
  /** The shared queue's reason when it lists this session as waiting on the person. */
  queueLabel?: string;
  isBotConversation?: boolean;
}

/**
 * What the session header says beside the title: the session's state, in the same words and
 * by the same rule as its sidebar row (the task rule with the shared queue overlaid), and how
 * many subagents it started. The count is the total, as on the sidebar chip and the composer
 * strip; how many of them still run is kept for the control's label. A finished session that
 * used subagents keeps its count, since that is the way to them from the conversation.
 * Returns null when there is nothing to say, and always for bot conversations, which have
 * their own header.
 */
export function getSessionHeaderStatus({
  task,
  childTasks,
  queueLabel,
  isBotConversation = false,
}: SessionHeaderStatusInput): SessionHeaderStatus | null {
  if (!task || isBotConversation || task.agentConfig?.botConversation === true) return null;

  const activityOf = withAttentionOverlay(
    queueLabel ? new Map([[task.id, queueLabel]]) : undefined,
  );
  const activity = activityOf(task);
  const state = activity
    ? { label: activity.label, needsYou: activity.category === "needs-you" }
    : null;

  const subagents = childTasks.filter(
    (child) => child.parentTaskId === task.id && child.agentType === "sub",
  );
  const agents =
    subagents.length > 0
      ? {
          total: subagents.length,
          running: subagents.filter(
            (child) => getSidebarSessionActivity(child)?.category === "running",
          ).length,
        }
      : null;

  if (!state && !agents) return null;
  return { state, agents };
}

/** "3 agents", "1 agent". */
export function formatSessionHeaderAgentCount(
  total: number,
  language: SupportedLanguage = "en",
): string {
  return conversationCopy[language].sessionHeader.agentCount(total);
}

/** The count control's accessible label and tooltip. */
export function describeSessionHeaderAgents(
  agents: { total: number; running: number },
  language: SupportedLanguage = "en",
): string {
  return conversationCopy[language].sessionHeader.agentsDescription(agents.total, agents.running);
}
