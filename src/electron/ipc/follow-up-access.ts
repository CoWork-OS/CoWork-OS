import type { z } from "zod";
import type { TaskMessageSchema } from "../utils/validation";

type FollowUpAccess = Pick<
  z.infer<typeof TaskMessageSchema>,
  "permissionMode" | "shellAccess" | "accessProfileId"
>;

/**
 * The access settings a follow-up message may change on its task. They decide what the agent can
 * do on the owner's computer without asking, so a guest's are ignored and the task keeps the
 * owner's. The message itself is still sent: the composer attaches these to every message.
 */
export function followUpAccessOptions(
  message: FollowUpAccess,
  isLocalOwner: boolean,
): FollowUpAccess {
  if (!isLocalOwner) return {};
  return {
    ...(message.permissionMode ? { permissionMode: message.permissionMode } : {}),
    ...(message.shellAccess !== undefined ? { shellAccess: message.shellAccess } : {}),
    ...(message.accessProfileId ? { accessProfileId: message.accessProfileId } : {}),
  };
}
