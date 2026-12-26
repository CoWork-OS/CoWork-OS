import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { IPC_CHANNELS } from "../../shared/types";
import type { PrincipalCapabilityMiddleware } from "../security/PrincipalCapabilityMiddleware";
import type { AgentDaemon } from "../agent/daemon";
import type { RecurringApprovalService } from "../security/recurring-approval-repository-facades";
import { InputRequestResponseSchema, validateInput } from "../utils/validation";

interface ApprovalControlHandlerDeps {
  agentDaemon: Pick<
    AgentDaemon,
    | "listInputRequests"
    | "respondToInputRequest"
    | "setSessionAutoApproveAll"
    | "getSessionAutoApproveAll"
  >;
  recurringApprovals: Pick<RecurringApprovalService, "list" | "revoke">;
  principals: PrincipalCapabilityMiddleware;
}

function requireString(value: unknown, field: string): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) throw new Error(`${field} is required.`);
  return normalized;
}

function optionalString(value: unknown): string | undefined {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || undefined;
}

/**
 * Input requests, session auto-approve and recurring approval rules. A window that accepted a
 * session invite is bound to the invited principal, so each handler checks who is calling: a
 * guest reaches only the input requests of tasks shared with them, and the rest is owner-only.
 */
export function setupApprovalControlHandlers(deps: ApprovalControlHandlerDeps): void {
  const { agentDaemon, principals, recurringApprovals } = deps;
  const requireOwner = (event: IpcMainInvokeEvent, action: string): void =>
    principals.authorizeGlobalManage(principals.principalForClient(event.sender.id), action);

  ipcMain.handle(IPC_CHANNELS.INPUT_REQUEST_LIST, async (event, data) => {
    const limit =
      typeof data?.limit === "number" && Number.isFinite(data.limit)
        ? Math.min(500, Math.max(1, Math.floor(data.limit)))
        : 200;
    const offset =
      typeof data?.offset === "number" && Number.isFinite(data.offset)
        ? Math.max(0, Math.floor(data.offset))
        : 0;
    const taskId = typeof data?.taskId === "string" ? data.taskId.trim() : "";
    const status = typeof data?.status === "string" ? data.status.trim() : "";
    const normalizedStatus =
      status === "pending" || status === "submitted" || status === "dismissed" ? status : undefined;

    const principalId = principals.principalForClient(event.sender.id);
    const loadPage = (pageLimit: number, pageOffset: number) =>
      agentDaemon.listInputRequests({
        limit: pageLimit,
        offset: pageOffset,
        ...(taskId ? { taskId } : {}),
        ...(normalizedStatus ? { status: normalizedStatus } : {}),
      });
    if (taskId) {
      await principals.authorizeTaskRead(taskId, principalId);
      return loadPage(limit, offset);
    }
    // One check per task: a task can have many requests.
    const checks = new Map<string, Promise<void>>();
    const { items } = await principals.filterAndPaginate(
      loadPage,
      (request) => {
        const check =
          checks.get(request.taskId) ?? principals.authorizeTaskRead(request.taskId, principalId);
        checks.set(request.taskId, check);
        return check;
      },
      principalId,
      limit,
      offset,
    );
    return items;
  });

  ipcMain.handle(IPC_CHANNELS.INPUT_REQUEST_RESPOND, async (event, data) => {
    const validated = validateInput(InputRequestResponseSchema, data, "input request response");
    const principalId = principals.principalForClient(event.sender.id);
    if (!principals.isLocalOwner(principalId)) {
      await principals.authorizeInputRequest(validated.requestId, "approve", principalId);
    }
    // Answered in this app's window: the origin is set here, never by the renderer.
    return agentDaemon.respondToInputRequest({ ...validated, origin: "desktop" });
  });

  // Session auto-approve handlers
  ipcMain.handle(
    IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_SET,
    async (event, enabled: boolean) => {
      requireOwner(event, "change session auto-approve");
      agentDaemon.setSessionAutoApproveAll(!!enabled);
    },
  );

  ipcMain.handle(IPC_CHANNELS.APPROVAL_SESSION_AUTO_APPROVE_GET, async (event) => {
    requireOwner(event, "read session auto-approve");
    return agentDaemon.getSessionAutoApproveAll();
  });

  ipcMain.handle(IPC_CHANNELS.RECURRING_APPROVAL_LIST, async (event, request?: Any) => {
    requireOwner(event, "list recurring approvals");
    return recurringApprovals.list({
      workspaceId: optionalString(request?.workspaceId),
      includeRevoked: request?.includeRevoked === true,
    });
  });
  ipcMain.handle(IPC_CHANNELS.RECURRING_APPROVAL_REVOKE, async (event, ruleId: string) => {
    requireOwner(event, "revoke recurring approvals");
    return recurringApprovals.revoke(requireString(ruleId, "ruleId"));
  });
}
