/**
 * The one thing the agent code imports from the Studio. A session that belongs to a film's crew
 * gets the Studio tools through it; for every other session, and while the Studio is not
 * running, nothing changes.
 */
import type { StudioProjectKind } from "../../../shared/studio";
import type { StudioToolLimits, StudioToolResult } from "../contracts";
import type { StudioToolDefinition, StudioToolName } from "../tools";

export interface StudioMcpAccess {
  /**
   * Name of the MCP server. It is another one for every agent, so that a server which the
   * agent's own settings call "studio" is never taken for this one.
   */
  name: string;
  kind?: StudioProjectKind;
  /** Set when the server is not the Studio's: it offers the person's connectors and skills. */
  offers?: "shared";
  /** Loopback address and the token of this one agent. */
  http: { url: string; token: string };
  /** For programs that speak MCP only over standard input and output. */
  stdio: { command: string; args: string[]; env: Record<string, string> };
}

export interface StudioBridge {
  /** The seat this session fills, or null. */
  seatForTask(taskId: string): Promise<{ seatId: string; kind?: StudioProjectKind } | null>;
  /** Resolve the current role on a replacement external conversation, never from chat history. */
  briefingForTask?(taskId: string, seatId: string): Promise<string>;
  tools: readonly StudioToolDefinition[];
  call(
    seatId: string,
    tool: StudioToolName,
    input: unknown,
    signal?: AbortSignal,
    limits?: StudioToolLimits,
  ): Promise<StudioToolResult>;
  mcpFor(seatId: string, kind?: StudioProjectKind): Promise<StudioMcpAccess>;
  /**
   * The address of `mcpFor` takes calls only during a turn. `check` runs before each of them and
   * throws when the session may not go on. The returned function ends the turn and its calls.
   */
  openMcpTurn(seatId: string, check: () => void): () => void;
}

let current: StudioBridge | null = null;

export function setStudioBridge(bridge: StudioBridge | null): void {
  current = bridge;
}

export function getStudioBridge(): StudioBridge | null {
  return current;
}
