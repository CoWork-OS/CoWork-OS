import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS, type SessionHumanCapability } from "../../shared/types";
import type { PrincipalCapabilityMiddleware } from "../security/PrincipalCapabilityMiddleware";
import type { ManagedSessionService } from "../managed/ManagedSessionService";
import {
  ManagedSessionRequirementCorrectionRequestSchema,
  SessionHandoffExportIpcRequestSchema,
} from "../../shared/managed-session-schemas";
import { StringIdSchema, validateInput } from "../utils/validation";

interface ManagedSessionHandlerDeps {
  managedSessionService: Pick<
    ManagedSessionService,
    | "listSessions"
    | "getSession"
    | "createSession"
    | "sendUserMessage"
    | "sendEvent"
    | "resumeSession"
    | "cancelSession"
    | "exportHandoff"
    | "listSessionEvents"
    | "getSessionWorkpaper"
  >;
  principals: PrincipalCapabilityMiddleware;
  checkRateLimit: (channel: string) => void;
}

/**
 * Managed session handlers. A window that accepted a session invite is bound to the invited
 * principal, so each handler checks who is calling. The local owner skips the membership check:
 * it refuses sessions with no work context, and the owner's older sessions have none.
 */
export function setupManagedSessionHandlers(deps: ManagedSessionHandlerDeps): void {
  const { managedSessionService, principals, checkRateLimit } = deps;
  const authorizeSession = async (
    event: IpcMainInvokeEvent,
    sessionId: string,
    capability: SessionHumanCapability,
  ): Promise<void> => {
    const principalId = principals.principalForClient(event.sender.id);
    if (principals.isLocalOwner(principalId)) return;
    await principals.authorizeManagedSession(sessionId, capability, principalId);
  };
  /** The service gives the agent an attached artifact's path, so a guest must be able to see it. */
  const authorizeAttachments = async (event: IpcMainInvokeEvent, content: Any): Promise<void> => {
    const principalId = principals.principalForClient(event.sender.id);
    if (principals.isLocalOwner(principalId)) return;
    for (const item of content) {
      if (item?.type === "file") {
        await principals.authorizeArtifact(item.artifactId, "view", principalId);
      }
    }
  };

  ipcMain.handle(IPC_CHANNELS.MANAGED_SESSION_LIST_IPC, async (event, params?: Any) => {
    const principalId = principals.principalForClient(event.sender.id);
    if (principals.isLocalOwner(principalId)) return managedSessionService.listSessions(params);
    const { items } = await principals.filterAndPaginate(
      (limit, offset) => managedSessionService.listSessions({ ...params, limit, offset }),
      (session) => principals.authorizeManagedSession(session.id, "view", principalId),
      principalId,
      params?.limit,
      params?.offset,
    );
    return items;
  });
  ipcMain.handle(IPC_CHANNELS.MANAGED_SESSION_GET_IPC, async (event, sessionId: string) => {
    const validatedSessionId = validateInput(StringIdSchema, sessionId, "session ID");
    await authorizeSession(event, validatedSessionId, "view");
    return (await managedSessionService.getSession(validatedSessionId)) || null;
  });
  ipcMain.handle(IPC_CHANNELS.MANAGED_SESSION_CREATE_IPC, async (event, request: Any) => {
    principals.authorizeGlobalManage(
      principals.principalForClient(event.sender.id),
      "create managed sessions",
    );
    return managedSessionService.createSession(request);
  });
  ipcMain.handle(
    IPC_CHANNELS.MANAGED_SESSION_SEND_USER_MESSAGE_IPC,
    async (event, request: Any) => {
      const validatedSessionId = validateInput(StringIdSchema, request?.sessionId, "session ID");
      await authorizeSession(event, validatedSessionId, "contribute");
      const content = request.content || [];
      await authorizeAttachments(event, content);
      return managedSessionService.sendUserMessage(
        validatedSessionId,
        content,
        typeof request.expectedTurnId === "string" ? request.expectedTurnId : undefined,
      );
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.MANAGED_SESSION_CORRECT_REQUIREMENT_IPC,
    async (event, request: unknown) => {
      const validated = validateInput(
        ManagedSessionRequirementCorrectionRequestSchema,
        request,
        "managed session requirement correction",
      );
      await authorizeSession(event, validated.sessionId, "contribute");
      return managedSessionService.sendEvent(validated.sessionId, validated.event);
    },
  );
  ipcMain.handle(IPC_CHANNELS.MANAGED_SESSION_RESUME_IPC, async (event, sessionId: string) => {
    const validatedSessionId = validateInput(StringIdSchema, sessionId, "session ID");
    await authorizeSession(event, validatedSessionId, "manage");
    return managedSessionService.resumeSession(validatedSessionId);
  });
  ipcMain.handle(IPC_CHANNELS.MANAGED_SESSION_CANCEL_IPC, async (event, sessionId: string) => {
    const validatedSessionId = validateInput(StringIdSchema, sessionId, "session ID");
    await authorizeSession(event, validatedSessionId, "manage");
    return managedSessionService.cancelSession(validatedSessionId);
  });
  ipcMain.handle(IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC, async (event, request: unknown) => {
    checkRateLimit(IPC_CHANNELS.SESSION_HANDOFF_EXPORT_IPC);
    const validated = validateInput(
      SessionHandoffExportIpcRequestSchema,
      request,
      "session handoff export",
    );
    // The schema allows exactly one of the two IDs.
    if (validated.sessionId) {
      await authorizeSession(event, validated.sessionId, "manage");
    } else if (validated.taskId) {
      const principalId = principals.principalForClient(event.sender.id);
      if (!principals.isLocalOwner(principalId)) {
        await principals.authorizeTask(validated.taskId, "manage", principalId);
      }
    }
    return managedSessionService.exportHandoff(validated);
  });
  ipcMain.handle(
    IPC_CHANNELS.MANAGED_SESSION_EVENTS_LIST_IPC,
    async (event, payload: { sessionId: string; limit?: number }) => {
      const validatedSessionId = validateInput(StringIdSchema, payload?.sessionId, "session ID");
      await authorizeSession(event, validatedSessionId, "view");
      return managedSessionService.listSessionEvents(validatedSessionId, payload.limit);
    },
  );
  ipcMain.handle(
    IPC_CHANNELS.MANAGED_SESSION_WORKPAPER_GET_IPC,
    async (event, sessionId: string) => {
      const validatedSessionId = validateInput(StringIdSchema, sessionId, "session ID");
      await authorizeSession(event, validatedSessionId, "view");
      return managedSessionService.getSessionWorkpaper(validatedSessionId);
    },
  );
}
