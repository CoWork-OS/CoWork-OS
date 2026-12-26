import { ipcMain, type WebContents } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import { createLogger } from "../utils/logger";
import { validateInput } from "../utils/validation";
import type {
  SessionMembershipService,
  WorkContextService,
} from "../workspaces/workspaces-repository-facades";

const logger = createLogger("SessionInvite");

const SessionInviteAcceptSchema = z.object({
  token: z.string().trim().min(1).max(200),
  displayName: z.string().trim().min(1),
});

interface SessionInviteHandlerDeps {
  memberships: Pick<SessionMembershipService, "acceptInvite" | "registerClientPrincipal">;
  workContexts: Pick<WorkContextService, "get">;
}

/**
 * Loads the window's page again, so nothing the owner had open stays in it: the sidebar, the
 * open session and its messages. Then opens the shared session.
 */
function reloadAsGuest(contents: WebContents, taskId: string | undefined): void {
  // After this turn, so the page gets its answer first.
  setTimeout(() => {
    if (contents.isDestroyed()) return;
    if (taskId) {
      contents.once("did-finish-load", () => contents.send(IPC_CHANNELS.NAVIGATE_TO_TASK, taskId));
    }
    contents.reload();
  }, 0);
}

/** Accepting an invite makes the calling window act as the invited person from then on. */
export function setupSessionInviteAcceptHandler(deps: SessionInviteHandlerDeps): void {
  const { memberships, workContexts } = deps;
  ipcMain.handle(IPC_CHANNELS.SESSION_INVITE_ACCEPT_IPC, async (event, request: unknown) => {
    const { token, displayName } = validateInput(
      SessionInviteAcceptSchema,
      request,
      "session invite",
    );
    const result = await memberships.acceptInvite({ token, displayName });
    memberships.registerClientPrincipal(event.sender.id, result.principal.principalId);
    let taskId: string | undefined;
    try {
      const context = await workContexts.get(result.member.contextId);
      taskId = context?.activeTaskId ?? context?.taskIds[0];
    } catch (error) {
      // The guest can still open the session from the sidebar.
      logger.warn("Could not find the shared session to open:", error);
    }
    reloadAsGuest(event.sender, taskId);
    return result;
  });
}
