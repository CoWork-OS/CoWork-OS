/** How a call of the shared tools reads in the session's history: as what it was for. */
import { studioInputForHistory } from "../claude-code/studio-tools";
import type { SharedToolName } from "./definitions";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** The connector's own tool instead of `connector_call`. Flat, short and without secrets. */
export function sharedCallForHistory(
  name: SharedToolName,
  input: Record<string, unknown>,
): { tool: string; input: Record<string, unknown> } {
  if (name === "connector_call") {
    const { tool, input: args } = input;
    const given = isRecord(args) ? studioInputForHistory(args) : {};
    // The agent wrote this name. One that is not a connector's must not read like an action.
    return typeof tool === "string" && /^mcp_[\w.:-]{1,120}$/.test(tool)
      ? { tool, input: given }
      : { tool: name, input: studioInputForHistory({ tool }) };
  }
  if (name === "skill_read") return { tool: "Skill", input: studioInputForHistory(input) };
  return { tool: name, input: studioInputForHistory(input) };
}
