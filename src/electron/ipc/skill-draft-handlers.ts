/**
 * The window's side of skill drafts (docs/skill-suggestions.md): list a task's drafts, and the
 * person's Save and Not now. `skillDraft:save` is the only way a draft's card becomes a skill,
 * so it is not on the guest allowlist and no agent tool reaches it.
 */
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import { SKILL_DRAFT_LIMITS } from "../../shared/skill-drafts";
import { IPC_CHANNELS } from "../../shared/types";
import type { SkillDraftService } from "../agent/skills/SkillDraftService";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const typed = (max: number) => z.string().trim().min(1).max(max);
const draftRef = {
  taskId: z.string().uuid(),
  draftId: z
    .string()
    .max(128)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
};
const listSchema = z.object({ taskId: draftRef.taskId }).strict();
const declineSchema = z.object(draftRef).strict();
const saveSchema = z
  .object({
    ...draftRef,
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    edits: z
      .object({
        name: typed(SKILL_DRAFT_LIMITS.nameMaxChars),
        whenToUse: typed(SKILL_DRAFT_LIMITS.whenToUseMaxChars),
        instructions: typed(SKILL_DRAFT_LIMITS.instructionsMaxChars),
      })
      .strict()
      .optional(),
  })
  .strict();

export function setupSkillDraftHandlers(deps: {
  /** Refuses a window that is bound to someone without this right on the session. */
  authorizeTask: (
    event: IpcMainInvokeEvent,
    taskId: string,
    capability: "view" | "manage",
  ) => Promise<unknown>;
  service: Pick<SkillDraftService, "list" | "save" | "decline">;
}): void {
  const handle = <T extends { taskId: string }>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    schema: z.ZodType<T>,
    capability: "view" | "manage",
    action: (input: T) => Promise<unknown>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      const input = validateInput(schema, raw, "skill draft");
      await deps.authorizeTask(event, input.taskId, capability);
      return action(input);
    });
  };

  handle(IPC_CHANNELS.SKILL_DRAFT_LIST, RATE_LIMIT_CONFIGS.frequent, listSchema, "view", (input) =>
    deps.service.list(input.taskId),
  );
  handle(IPC_CHANNELS.SKILL_DRAFT_SAVE, RATE_LIMIT_CONFIGS.limited, saveSchema, "manage", (input) =>
    deps.service.save(input),
  );
  handle(
    IPC_CHANNELS.SKILL_DRAFT_DECLINE,
    RATE_LIMIT_CONFIGS.standard,
    declineSchema,
    "manage",
    (input) => deps.service.decline(input),
  );
}
