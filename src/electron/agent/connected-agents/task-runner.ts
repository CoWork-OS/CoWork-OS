/** Connects ConnectedAgentRunner to one CoWork task: its access, cards, events and history. */
import { getConnectedAgentRuntime } from "../../../shared/connected-agents";
import type { Task, Workspace } from "../../../shared/types";
import { loadPolicies } from "../../admin/policies";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import { UNATTENDED_ANSWER_MS } from "../approval-timeouts";
import { earlierConversation, eventsSinceEntry, firstPromptOf } from "../claude-code/history";
import { NobodyAnswered } from "../claude-code/permission";
import type { AgentDaemon } from "../daemon";
import { ENTERED_AGENT_FIELD, findSavedAgentSession, SAVED_SESSION_FIELD } from "./history";
import { ConnectedAgentRunner } from "./runner";
import { ConnectedAgentsStore } from "./settings";

type TaskDaemon = Pick<AgentDaemon, "requestApproval"> &
  Partial<Pick<AgentDaemon, "getTask" | "getTaskEvents">>;

export function createConnectedAgentTaskRunner(input: {
  daemon: TaskDaemon;
  getTask: () => Task;
  getWorkspace: () => Workspace;
  emitEvent: (type: string, payload: Record<string, unknown>) => void;
}): ConnectedAgentRunner {
  const { daemon } = input;
  const taskId = input.getTask().id;
  const runtime = () => getConnectedAgentRuntime(input.getTask().agentConfig);

  return new ConnectedAgentRunner({
    taskId,
    getWorkspace: input.getWorkspace,
    getAgent: () => ConnectedAgentsStore.get(runtime()?.agentId ?? ""),
    assertAccess: () =>
      assertAcpxExecutionAuthority(input.getWorkspace().permissions, loadPolicies().runtime),
    getChoices: () => runtime()?.options ?? {},
    emitEvent: input.emitEvent,
    ask: async (question, signal) => {
      let unanswered = false;
      // The task's own permission rules answer: an action they allow gets no card, a denied one
      // stays denied, and one that needs consent in every profile still asks.
      const approved = await daemon.requestApproval(
        taskId,
        question.type,
        question.description,
        question.details,
        {
          allowAutoApprove: question.unrecognized !== true,
          requireExplicitApproval: question.unrecognized === true,
          noStandingApproval: true,
          askInFullAccess: true,
          answerWithinMs: UNATTENDED_ANSWER_MS,
          onUnanswered: () => {
            unanswered = true;
          },
          signal,
        },
      );
      if (unanswered) throw new NobodyAnswered();
      return approved;
    },
    loadSessionId: (agentId) =>
      // A conversation from before the session left the agent lacks everything said since.
      findSavedAgentSession(
        eventsSinceEntry(
          daemon.getTaskEvents?.(taskId, { types: ["log"] }) ?? [],
          ENTERED_AGENT_FIELD,
        ).events,
        agentId,
        input.getWorkspace().path,
      ),
    saveSessionId: (agentId, id) =>
      input.emitEvent("log", {
        message: "The agent's conversation started.",
        [SAVED_SESSION_FIELD]: { id, agentId, cwd: input.getWorkspace().path },
      }),
    earlierConversation: () => {
      const task = input.getTask();
      const source = task.branchFromTaskId ? daemon.getTask?.(task.branchFromTaskId) : undefined;
      const messages =
        daemon.getTaskEvents?.(taskId, { types: ["user_message", "assistant_message"] }) ?? [];
      return earlierConversation(messages, firstPromptOf(source ?? task));
    },
  });
}
