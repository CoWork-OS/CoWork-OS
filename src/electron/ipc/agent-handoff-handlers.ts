import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { AGENT_HANDOFF_IPC } from "../../shared/agent-handoff";
import { CLAUDE_CODE_MODELS, CLAUDE_CODE_EFFORTS, LLM_PROVIDER_TYPES } from "../../shared/types";
import type { AgentHandoffService } from "../agent/handoff/service";
import { rateLimiter, RATE_LIMIT_CONFIGS } from "../utils/rate-limiter";
import { ConnectedAgentChoicesSchema, validateInput } from "../utils/validation";
import { isMainWindowSender } from "./claude-code-handlers";

const destination = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("model"),
      providerType: z.enum(LLM_PROVIDER_TYPES),
      modelKey: z.string().trim().min(1).max(200),
      reasoningEffort: z
        .enum(["none", "low", "medium", "high", "xhigh", "max", "ultra", "extra_high"])
        .optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("claude-code"),
      model: z.enum(CLAUDE_CODE_MODELS).optional(),
      effort: z.enum(CLAUDE_CODE_EFFORTS).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("agent"),
      agentId: z.string().uuid(),
      choices: ConnectedAgentChoicesSchema,
    })
    .strict(),
]);
const preview = z
  .object({ taskId: z.string().uuid(), destination: destination.optional() })
  .strict();
const create = preview
  .extend({
    destination,
    revision: z.string().regex(/^[0-9a-f]{64}$/),
    paths: z.array(z.string().min(1).max(4096)).max(50),
    note: z.string().max(2000),
    confirmAccess: z.literal(true),
  })
  .strict();

export function setupAgentHandoffHandlers(deps: {
  getMainWindow: () => BrowserWindow | null;
  authorizeTask: (event: IpcMainInvokeEvent, taskId: string) => Promise<unknown>;
  service: () => Pick<AgentHandoffService, "preview" | "create">;
}) {
  const authorize = async (event: IpcMainInvokeEvent, channel: string, taskId: string) => {
    if (!isMainWindowSender(event, deps.getMainWindow()))
      throw new Error("Open this handoff in the main window.");
    if (!rateLimiter.check(channel))
      throw new Error("Wait a moment before making another transfer.");
    await deps.authorizeTask(event, taskId);
  };
  rateLimiter.configure(AGENT_HANDOFF_IPC.PREVIEW, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(AGENT_HANDOFF_IPC.CREATE, RATE_LIMIT_CONFIGS.expensive);
  ipcMain.handle(AGENT_HANDOFF_IPC.PREVIEW, async (event, raw: unknown) => {
    const input = validateInput(preview, raw, "handoff");
    await authorize(event, AGENT_HANDOFF_IPC.PREVIEW, input.taskId);
    return deps.service().preview(input);
  });
  ipcMain.handle(AGENT_HANDOFF_IPC.CREATE, async (event, raw: unknown) => {
    const input = validateInput(create, raw, "handoff selection");
    await authorize(event, AGENT_HANDOFF_IPC.CREATE, input.taskId);
    return deps.service().create(input);
  });
}
