/** The names of the shared connector and skill tools inside a Claude Code turn. */
import {
  SHARED_TOOL_NAMES,
  isSharedToolName,
  type SharedToolName,
} from "../shared-tools/definitions";

/** Has to match APPROVAL_SERVER_NAME: Claude Code builds the names from the server's. */
const PREFIX = "mcp__cowork__";

/** The full names, as Claude Code reports and requests them. Nothing else is ever let through. */
export const CLAUDE_CODE_SHARED_TOOLS: ReadonlySet<string> = new Set(
  SHARED_TOOL_NAMES.map((name) => PREFIX + name),
);

/** CoWork's own name of a shared tool Claude Code called, or undefined for any other tool. */
export function sharedToolOf(name: string): SharedToolName | undefined {
  const own = name.startsWith(PREFIX) ? name.slice(PREFIX.length) : "";
  return isSharedToolName(own) ? own : undefined;
}
