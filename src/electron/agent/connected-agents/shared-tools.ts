/**
 * The person's connectors and skills for agents they added: a loopback MCP server of its own,
 * beside the Studio's and built like it. Every session has its own token, and calls are answered
 * only while a turn of that session runs.
 */
import type { StudioMcpAccess } from "../../studio/crew/bridge";
import { StudioMcpServer } from "../../studio/crew/mcp-server";
import {
  isSharedToolName,
  SHARED_READ_TOOLS,
  sharedTools,
  type SharedToolName,
} from "../shared-tools/definitions";
import type { SharedTurnTools } from "../shared-tools/turn-tools";
import { isServerToolCall } from "./permission";
import type { AgentToolCall } from "./tool-calls";

/** Marks a connection's server as this one and not the Studio's. */
export const SHARED_OFFER = "shared";
/** Many programs give up on a tool after a minute. */
export const ANSWER_CALL_WITHIN_MS = 45_000;

export interface SharedToolsForAgent {
  access: StudioMcpAccess;
  /** `check` runs before every call; the returned function ends the turn. */
  openTurn: (check: () => void) => () => void;
}

/** The turn that runs in each session now. */
const turns = new Map<string, SharedTurnTools>();
let server: StudioMcpServer | undefined;

const started = () =>
  (server ??= new StudioMcpServer({
    call: async () => ({ ok: false, text: "The Studio is not part of this session." }),
    catalog: {
      name: "CoWork OS",
      prefix: "cowork",
      tools: (taskId) =>
        (turns.get(taskId)?.tools ?? sharedTools()).map((tool) => ({
          ...tool,
          readOnly: SHARED_READ_TOOLS.includes(tool.name),
        })),
      call: async ({ seatId, tool, input, signal }) => {
        const turn = turns.get(seatId);
        if (!turn || !isSharedToolName(tool)) return { ok: false, text: "This turn is over." };
        return turn.call(tool, input, signal);
      },
      turnOver: "Your turn is over. These tools work again in the next one.",
      notAllowed:
        "This session may not use the user's connectors and skills any more: it was stopped, or its access changed. End your turn.",
    },
  }));

export async function sharedToolsForAgent(
  taskId: string,
  tools: SharedTurnTools,
): Promise<SharedToolsForAgent> {
  const access = await started().accessFor(taskId);
  return {
    access: { ...access, offers: SHARED_OFFER },
    openTurn: (check) => {
      turns.set(taskId, tools);
      const close = started().openTurn(taskId, check);
      return () => {
        tools.end();
        close();
        if (turns.get(taskId) === tools) turns.delete(taskId);
      };
    },
  };
}

/** The shared tool a request or a report is about, or undefined for anything else. */
export function sharedToolCallOf(
  call: AgentToolCall,
  serverName: string,
): SharedToolName | undefined {
  return isServerToolCall(call, serverName, sharedTools());
}

/** The input of such a call, without the wrapper some agents put around it. */
export function sharedInputOf(call: AgentToolCall): Record<string, unknown> {
  const { args } = call.input;
  return "toolName" in call.input && args && typeof args === "object"
    ? (args as Record<string, unknown>)
    : call.input;
}
