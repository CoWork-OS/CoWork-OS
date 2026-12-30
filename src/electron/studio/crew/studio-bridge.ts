/** The bridge of `bridge.ts` over a running crew. The Studio sets it once both parts are up. */
import type { CrewPort } from "../contracts";
import { STUDIO_TOOLS } from "../tools";
import type { StudioBridge } from "./bridge";
import type { StudioMcpServer } from "./mcp-server";

export function createStudioBridge(deps: {
  crew: Pick<CrewPort, "call" | "seatForTask" | "briefing">;
  mcp: Pick<StudioMcpServer, "accessFor" | "openTurn">;
}): StudioBridge {
  return {
    async seatForTask(taskId) {
      const found = await deps.crew.seatForTask(taskId);
      return found
        ? { seatId: found.seat.id, ...(found.film.kind ? { kind: found.film.kind } : {}) }
        : null;
    },
    async briefingForTask(taskId, seatId) {
      const current = await deps.crew.seatForTask(taskId);
      if (!current || current.seat.id !== seatId || current.film.archivedAt !== undefined)
        throw new Error("This session is no longer active in the project.");
      return deps.crew.briefing(current.seat, current.film);
    },
    tools: STUDIO_TOOLS,
    call: (seatId, tool, input, signal, limits) =>
      deps.crew.call({
        seatId,
        tool,
        input,
        ...(signal ? { signal } : {}),
        ...(limits ? { limits } : {}),
      }),
    mcpFor: (seatId, kind) => deps.mcp.accessFor(seatId, kind),
    openMcpTurn: (seatId, check) => deps.mcp.openTurn(seatId, check),
  };
}
