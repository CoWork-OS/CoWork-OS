import { isPersonalRuntime } from "../../shared/connected-agents";
import type { WatchedSession } from "../../shared/pull-request-watch";
import type { AgentDaemon } from "../agent/daemon";
import { continuesAfterTurn } from "../agent/background-process-notifications";

export type WatchDaemon = Pick<AgentDaemon, "getTask" | "getWatchdogTaskRuntime" | "sendMessage">;

/** What a session can take right now; null when it was deleted or archived. */
export function watchedSession(daemon: WatchDaemon, taskId: string): WatchedSession | null {
  const task = daemon.getTask(taskId);
  if (!task || task.sessionArchived) return null;
  // Agents the person installed or added only take messages the person sends (their admission
  // checks refuse anything else). Those sessions are watched, never asked.
  const canAsk =
    continuesAfterTurn(task) &&
    !isPersonalRuntime(task.agentConfig) &&
    !task.agentConfig?.externalRuntime;
  const runtime = daemon.getWatchdogTaskRuntime(taskId);
  if (runtime.waitingForUser) return { state: "waiting", canAsk };
  if (runtime.executorRunning || runtime.queued || runtime.retryPending)
    return { state: "busy", canAsk };
  switch (task.status) {
    case "completed":
      return { state: "idle", canAsk };
    case "failed":
      return { state: "failed", canAsk };
    case "cancelled":
    case "interrupted":
      return { state: "stopped", canAsk };
    case "paused":
    case "blocked":
      return { state: "waiting", canAsk };
    default:
      return { state: "busy", canAsk };
  }
}

/** Asks the session to continue, as a notice from CoWork: never as the person's own words. */
export async function askWatchedSession(
  daemon: WatchDaemon,
  taskId: string,
  message: string,
  messageId: string,
): Promise<void> {
  const result = await daemon.sendMessage(taskId, message, undefined, undefined, {
    messageSource: "agent",
    senderLabel: "Pull request watch",
    notificationKind: "pull_request",
    messageId,
    deliveryMode: "follow_up",
    returnOnAccepted: true,
  });
  if (result.deliveryStatus === "failed" || result.deliveryStatus === "quarantined")
    throw new Error("The session didn't take the message.");
}
