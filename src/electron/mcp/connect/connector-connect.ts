/**
 * Asking the person to sign in to an MCP integration from inside a task (the "connect" card).
 *
 * Only integrations the person already set up are offered: a server that is configured and
 * enabled, not blocked by policy, whose last error says it needs sign-in. Nothing here adds a
 * server, stores a credential or signs in; signing in is the server's own OAuth flow, started
 * by the person from the card.
 */
import { isAutomatedTaskLike, isSpeculativeTask } from "../../../shared/automated-task-detection";
import type { ConnectorConnectTarget } from "../../../shared/connector-connect";
import type { Task } from "../../../shared/types";
import { createHash } from "node:crypto";
import { MCP_AUTH_REQUIRED } from "../oauth/mcp-oauth";
import { MCPSettingsManager } from "../settings";
import type { MCPServerConfig, MCPServerStatus } from "../types";

/**
 * Error text that means the integration needs the person to sign in (again). A bare "401" in
 * text is not enough (a server can say it about anything); the HTTP status is checked instead.
 */
const SIGN_IN_ERROR =
  /needs authorization|sign in (?:again|to continue|from settings)|token refresh failed|refresh token (?:is )?(?:not configured|expired|revoked)|access token (?:is )?(?:not configured|expired)|expired or revoked|invalid_grant|not authenticated|authentication required|login required|\b401 unauthori[sz]ed\b|invalid token/i;

/** True when an MCP call or connection failed because the integration needs sign-in. */
export function isMcpSignInError(error: unknown): boolean {
  const value = error as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
  };
  if (value?.code === MCP_AUTH_REQUIRED) return true;
  const status = Number(value?.status ?? value?.statusCode ?? NaN);
  if (status === 401) return true;
  const message =
    typeof value?.message === "string" ? value.message : typeof error === "string" ? error : "";
  return SIGN_IN_ERROR.test(message);
}

/**
 * A one-way fingerprint of a server's stored credential, to tell a new sign-in from a reconnect
 * with the same one. Held in memory only; the credential itself never leaves the settings.
 */
export function mcpCredentialFingerprint(serverId: string): string {
  const auth = MCPSettingsManager.getServer(serverId)?.auth;
  return createHash("sha256")
    .update(JSON.stringify(auth ?? null))
    .digest("hex");
}

/** The card starts the server's own sign-in when it has OAuth; otherwise it opens Settings. */
export function connectorSignInKind(config: MCPServerConfig): ConnectorConnectTarget["signIn"] {
  return config.auth?.type === "bearer" && config.auth.oauth ? "oauth" : "settings";
}

/**
 * Integrations that need sign-in now: configured, enabled, not blocked, not connected, and
 * whose last error was a sign-in error.
 */
export function listServersNeedingSignIn(
  servers: readonly MCPServerConfig[],
  statuses: readonly MCPServerStatus[],
  isBlocked: (server: MCPServerConfig) => boolean,
): Array<Pick<ConnectorConnectTarget, "serverId" | "serverName" | "signIn">> {
  const byId = new Map(statuses.map((status) => [status.id, status]));
  const out: Array<Pick<ConnectorConnectTarget, "serverId" | "serverName" | "signIn">> = [];
  for (const server of servers) {
    if (!server.enabled || isBlocked(server)) continue;
    const status = byId.get(server.id);
    if (status?.status === "connected" || status?.status === "connecting") continue;
    if (status?.blockedByPolicy) continue;
    const error = status?.error ?? server.lastError;
    if (!error || !isMcpSignInError(error)) continue;
    out.push({ serverId: server.id, serverName: server.name, signIn: connectorSignInKind(server) });
  }
  return out;
}

/** Sources of sessions the person started themselves, where a card has someone to answer it. */
const PERSON_STARTED_SOURCES = new Set<NonNullable<Task["source"]>>([
  "manual",
  "suggested_task",
  "side_chat",
]);

/**
 * A connect card is shown only in a top-level session the person started in the app and that
 * may ask them about hard blockers. Sub-agents, bots, automations, channel and CLI runs keep
 * failing as before: there may be no one there to sign in.
 */
export function canAskPersonToConnect(task: Task | undefined | null): boolean {
  if (!task) return false;
  return !(
    task.parentTaskId ||
    task.assignedAgentRoleId ||
    task.agentConfig?.botConversation === true ||
    isSpeculativeTask(task) ||
    isAutomatedTaskLike(task) ||
    !task.source ||
    !PERSON_STARTED_SOURCES.has(task.source) ||
    task.agentConfig?.gatewayContext ||
    task.agentConfig?.cli?.owner === "cowork-run" ||
    task.agentConfig?.humanInputPolicy === "none" ||
    task.agentConfig?.allowUserInput === false
  );
}
