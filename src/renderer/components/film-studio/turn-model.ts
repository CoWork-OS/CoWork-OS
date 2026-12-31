/** The turns of a program on a server as what is drawn: text, and tools with their results. */
import type { StudioTurn, StudioTurnEvent } from "../../../shared/studio";
import { formatDuration, formatNumber, formatUsd } from "./format";

export interface TurnTool {
  id: string;
  name: string;
  summary: string;
  /** open: no result was reported. */
  state: "open" | "ok" | "failed";
  result?: string;
}

export type TurnPart =
  | { kind: "text" | "thinking" | "notice" | "error"; text: string }
  | { kind: "tools"; tools: TurnTool[] };

/** Tools that follow one another stand together, each with its result. */
export function turnParts(events: readonly StudioTurnEvent[]): TurnPart[] {
  const parts: TurnPart[] = [];
  const byId = new Map<string, TurnTool>();
  for (const event of events) {
    if (event.type === "tool_done") {
      const tool = byId.get(event.id);
      if (!tool) continue;
      tool.state = event.ok ? "ok" : "failed";
      if (event.summary) tool.result = event.summary;
    } else if (event.type === "tool") {
      const tool: TurnTool = {
        id: event.id,
        name: event.name,
        summary: event.summary,
        state: "open",
      };
      byId.set(event.id, tool);
      const last = parts.at(-1);
      if (last?.kind === "tools") last.tools.push(tool);
      else parts.push({ kind: "tools", tools: [tool] });
    } else if (event.text.trim()) {
      parts.push({ kind: event.type, text: event.text });
    }
  }
  return parts;
}

export const isTurnOpen = (turn: Pick<StudioTurn, "state">): boolean =>
  turn.state === "starting" || turn.state === "running";

const ENDED: Record<StudioTurn["state"], string> = {
  starting: "",
  running: "",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  lost: "Lost",
};

/** `Done · 12 min · 48,210 tokens · $0.42 reported`; only what the program told. */
export function turnSummary(turn: StudioTurn): string {
  if (isTurnOpen(turn)) return "";
  const { inputTokens, outputTokens, costUsd } = turn.usage ?? {};
  const tokens = [inputTokens, outputTokens].filter((count) => count !== undefined);
  return [
    ENDED[turn.state],
    turn.endedAt !== undefined && formatDuration((turn.endedAt - turn.startedAt) / 1_000),
    tokens.length > 0 && `${formatNumber(tokens.reduce((sum, count) => sum + count, 0))} tokens`,
    costUsd !== undefined && `${formatUsd(costUsd)} reported`,
  ]
    .filter(Boolean)
    .join(" · ");
}
