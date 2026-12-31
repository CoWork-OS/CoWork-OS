/**
 * The Studio tools inside a Claude Code turn. A session that fills a seat in a film's crew gets
 * them over the turn's own loopback connection, next to the permission tool. Every other session
 * is started and checked exactly as before.
 */
import { getStudioBridge } from "../../studio/crew/bridge";
import type { StudioToolResult } from "../../studio/contracts";
import {
  STUDIO_TOOL_NAMES,
  studioToolsFor,
  type StudioToolDefinition,
  type StudioToolName,
} from "../../studio/tools";
import { redactForHistory } from "./process";

/** What one turn of an agent in a film's crew can call. */
export interface StudioTurnTools {
  tools: readonly StudioToolDefinition[];
  briefing?: () => Promise<string>;
  call(tool: StudioToolName, input: unknown, signal: AbortSignal): Promise<StudioToolResult>;
}

/** Has to match APPROVAL_SERVER_NAME: Claude Code builds the names from the server's. */
const PREFIX = "mcp__cowork__";
export function allowedStudioTools(studio: StudioTurnTools): ReadonlySet<string> {
  return new Set(
    studio.tools
      .map((tool) => PREFIX + tool.name)
      .filter((name) => CLAUDE_CODE_STUDIO_TOOLS.has(name)),
  );
}

/** The full names, as Claude Code reports and requests them. Nothing else is ever let through. */
export const CLAUDE_CODE_STUDIO_TOOLS: ReadonlySet<string> = new Set(
  STUDIO_TOOL_NAMES.map((name) => `${PREFIX}${name}`),
);

/** The Studio's own name of a tool Claude Code called, or undefined for any other tool. */
export function studioToolOf(name: string): string | undefined {
  return CLAUDE_CODE_STUDIO_TOOLS.has(name) ? name.slice(PREFIX.length) : undefined;
}

const MAX_SHOWN_TEXT = 2_000;
const MAX_SHOWN_ITEMS = 50;

/** The input of a call for the task's history: flat, short and without secrets. */
export function studioInputForHistory(input: Record<string, unknown>): Record<string, unknown> {
  const show = (value: unknown): unknown => {
    if (typeof value === "string") return redactForHistory(value, MAX_SHOWN_TEXT);
    return typeof value === "number" || typeof value === "boolean" ? value : undefined;
  };
  return Object.fromEntries(
    Object.entries(input)
      .slice(0, MAX_SHOWN_ITEMS)
      .map(([key, value]) => [
        key,
        Array.isArray(value) ? value.slice(0, MAX_SHOWN_ITEMS).map(show) : show(value),
      ])
      .filter(([, value]) => value !== undefined),
  );
}

/**
 * The tools for a turn that starts now, or null when the session is not in a film's crew. The
 * seat is looked up again for every call, because the person can remove the agent meanwhile.
 */
export async function studioToolsForTask(taskId: string): Promise<StudioTurnTools | null> {
  const bridge = getStudioBridge();
  const current = await bridge?.seatForTask(taskId);
  if (!bridge || !current) return null;
  return {
    briefing: bridge.briefingForTask
      ? () => bridge.briefingForTask!(taskId, current.seatId)
      : undefined,
    tools: current.kind ? studioToolsFor(current.kind) : bridge.tools,
    call: async (tool, input, signal) => {
      const seat = await bridge.seatForTask(taskId);
      if (!seat || seat.seatId !== current.seatId)
        return { ok: false, text: "You are not part of this project crew any more." };
      return bridge.call(seat.seatId, tool, input, signal);
    },
  };
}
