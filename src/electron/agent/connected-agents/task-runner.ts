/** Connects ConnectedAgentRunner to one CoWork task: its access, cards, events and history. */
import { getConnectedAgentRuntime } from "../../../shared/connected-agents";
import type { Task, Workspace } from "../../../shared/types";
import { getStudioBridge } from "../../studio/crew/bridge";
import { loadPolicies } from "../../admin/policies";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import { UNATTENDED_ANSWER_MS } from "../approval-timeouts";
import {
  earlierConversation,
  eventsSinceEntry,
  firstPromptOf,
  openingSourceOf,
} from "../claude-code/history";
import { NobodyAnswered } from "../claude-code/permission";
import type { AgentDaemon } from "../daemon";
import { ENTERED_AGENT_FIELD, findSavedAgentSession, SAVED_SESSION_FIELD } from "./history";
import { createSharedTurnTools, type SharedToolsDaemon } from "../shared-tools/turn-tools";
import { ConnectedAgentRunner } from "./runner";
import { ConnectedAgentsStore } from "./settings";
import { ANSWER_CALL_WITHIN_MS, sharedToolsForAgent } from "./shared-tools";

type TaskDaemon = Pick<AgentDaemon, "requestApproval" | "getAgentReplayEvents" | "getTask"> &
  Partial<SharedToolsDaemon>;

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
        eventsSinceEntry(daemon.getAgentReplayEvents(taskId, "log"), ENTERED_AGENT_FIELD).events,
        agentId,
        input.getWorkspace().path,
      ),
    saveSessionId: (agentId, id) =>
      input.emitEvent("log", {
        message: "The agent's conversation started.",
        [SAVED_SESSION_FIELD]: { id, agentId, cwd: input.getWorkspace().path },
      }),
    getStudio: async () => {
      const bridge = getStudioBridge();
      const seat = await bridge?.seatForTask(taskId);
      if (!bridge || !seat) return null;
      return {
        access: await bridge.mcpFor(seat.seatId, seat.kind),
        briefing: bridge.briefingForTask
          ? () => bridge.briefingForTask!(taskId, seat.seatId)
          : undefined,
        openTurn: (check) => bridge.openMcpTurn(seat.seatId, check),
      };
    },
    getShared: async ({ oneAtATime }) => {
      const shares = () => ConnectedAgentsStore.get(runtime()?.agentId ?? "")?.sharesTools === true;
      if (!shares()) return null;
      const tools = await createSharedTurnTools({
        daemon: daemon as SharedToolsDaemon,
        getTask: input.getTask,
        getWorkspace: input.getWorkspace,
        oneAtATime,
        asksBeforeChanges: true,
        answerWithinMs: () => UNATTENDED_ANSWER_MS,
        answerCallWithinMs: ANSWER_CALL_WITHIN_MS,
        assertAllowed: () => {
          if (!shares()) throw new Error("Turned off.");
        },
      });
      return sharedToolsForAgent(taskId, tools);
    },
    earlierConversation: () => {
      const task = input.getTask();
      const source = openingSourceOf(task, (id) => daemon.getTask(id));
      const messages = daemon.getAgentReplayEvents(taskId, "messages");
      return earlierConversation(messages, firstPromptOf(source ?? task));
    },
  });
}
