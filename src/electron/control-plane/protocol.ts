/**
 * WebSocket Control Plane Protocol
 *
 * Defines the frame types for communication over the WebSocket control plane.
 * Uses a tagged union pattern for type-safe message handling.
 */

import { randomUUID } from "crypto";

/**
 * Version of this protocol, sent in the answer to `connect`. Raise it only for a change that an
 * older desktop or host cannot work with: the two then refuse each other and ask for an update.
 */
export const CONTROL_PLANE_PROTOCOL_VERSION = 1;

/**
 * Frame type discriminator
 */
export const FrameType = {
  Request: "req",
  Response: "res",
  Event: "event",
} as const;

/**
 * Error shape for response frames
 */
export interface ErrorShape {
  code: string;
  message: string;
  details?: unknown;
}

/**
 * Request frame - sent by client to invoke a method
 */
export interface RequestFrame {
  type: typeof FrameType.Request;
  id: string;
  method: string;
  params?: unknown;
}

/**
 * Response frame - sent by server in response to a request
 */
export interface ResponseFrame {
  type: typeof FrameType.Response;
  id: string;
  ok: boolean;
  payload?: unknown;
  error?: ErrorShape;
}

/**
 * Event frame - sent by server to broadcast events
 */
export interface EventFrame {
  type: typeof FrameType.Event;
  event: string;
  payload?: unknown;
  seq?: number;
  stateVersion?: string;
}

/**
 * Union type for all frame types
 */
export type Frame = RequestFrame | ResponseFrame | EventFrame;

/**
 * Error codes
 */
export const ErrorCodes = {
  // Connection errors
  UNAUTHORIZED: "UNAUTHORIZED",
  CONNECTION_CLOSED: "CONNECTION_CLOSED",
  HANDSHAKE_TIMEOUT: "HANDSHAKE_TIMEOUT",

  // Request errors
  INVALID_FRAME: "INVALID_FRAME",
  UNKNOWN_METHOD: "UNKNOWN_METHOD",
  INVALID_PARAMS: "INVALID_PARAMS",
  METHOD_FAILED: "METHOD_FAILED",

  // Internal errors
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

/**
 * Validate and parse a frame from JSON
 *
 * Note: String fields (id, method, event) are validated to be non-empty after trimming.
 * This prevents whitespace-only values from being accepted.
 */
export function parseFrame(data: string): Frame | null {
  try {
    const parsed = JSON.parse(data);

    // Check frame type
    if (!parsed || typeof parsed !== "object") {
      return null;
    }

    const type = parsed.type;

    if (type === FrameType.Request) {
      if (typeof parsed.id !== "string" || !parsed.id.trim()) return null;
      if (typeof parsed.method !== "string" || !parsed.method.trim()) return null;
      return parsed as RequestFrame;
    }

    if (type === FrameType.Response) {
      if (typeof parsed.id !== "string" || !parsed.id.trim()) return null;
      if (typeof parsed.ok !== "boolean") return null;
      return parsed as ResponseFrame;
    }

    if (type === FrameType.Event) {
      if (typeof parsed.event !== "string" || !parsed.event.trim()) return null;
      return parsed as EventFrame;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Serialize a frame to JSON
 */
export function serializeFrame(frame: Frame): string {
  return JSON.stringify(frame);
}

/**
 * Create a request frame
 */
export function createRequestFrame(method: string, params?: unknown): RequestFrame {
  return {
    type: FrameType.Request,
    id: randomUUID(),
    method,
    params,
  };
}

/**
 * Create a success response frame
 */
export function createResponseFrame(requestId: string, payload?: unknown): ResponseFrame {
  return {
    type: FrameType.Response,
    id: requestId,
    ok: true,
    payload,
  };
}

/**
 * Create an error response frame
 */
export function createErrorResponse(
  requestId: string,
  code: ErrorCode,
  message: string,
  details?: unknown,
): ResponseFrame {
  return {
    type: FrameType.Response,
    id: requestId,
    ok: false,
    error: { code, message, details },
  };
}

/**
 * Create an event frame
 */
export function createEventFrame(
  event: string,
  payload?: unknown,
  seq?: number,
  stateVersion?: string,
): EventFrame {
  const frame: EventFrame = {
    type: FrameType.Event,
    event,
  };

  if (payload !== undefined) frame.payload = payload;
  if (seq !== undefined) frame.seq = seq;
  if (stateVersion !== undefined) frame.stateVersion = stateVersion;

  return frame;
}

/**
 * Standard event names
 */
export const Events = {
  // Connection events
  CONNECT_CHALLENGE: "connect.challenge",
  CONNECT_SUCCESS: "connect.success",

  // Task events
  TASK_CREATED: "task.created",
  TASK_UPDATED: "task.updated",
  TASK_COMPLETED: "task.completed",
  TASK_FAILED: "task.failed",
  TASK_EVENT: "task.event",
  MANAGED_SESSION_CREATED: "managedSession.created",
  MANAGED_SESSION_UPDATED: "managedSession.updated",
  MANAGED_SESSION_EVENT: "managedSession.event",
  MANAGED_SESSION_COMPLETED: "managedSession.completed",
  MANAGED_SESSION_FAILED: "managedSession.failed",

  // System events
  HEARTBEAT: "heartbeat",
  CONFIG_CHANGED: "config.changed",
  SHUTDOWN: "shutdown",

  // ACP (Agent Client Protocol) events
  ACP_AGENT_REGISTERED: "acp.agent.registered",
  ACP_AGENT_UNREGISTERED: "acp.agent.unregistered",
  ACP_AGENT_STATUS_CHANGED: "acp.agent.status_changed",
  ACP_MESSAGE_RECEIVED: "acp.message.received",
  ACP_TASK_UPDATED: "acp.task.updated",

  // Canvas events (cross-device)
  CANVAS_CONTENT_PUSHED: "canvas.content_pushed",
  CANVAS_SESSION_UPDATED: "canvas.session_updated",
} as const;

/**
 * Standard method names
 */
export const Methods = {
  APPLICATION_CAPABILITIES: "application.capabilities",
  APPLICATION_OPERATION_CREATE: "application.operation.create",
  APPLICATION_OPERATION_GET: "application.operation.get",
  APPLICATION_OPERATION_LIST: "application.operation.list",
  APPLICATION_OPERATION_PREPARE: "application.operation.prepare",
  APPLICATION_OPERATION_EXECUTE: "application.operation.execute",
  APPLICATION_OPERATION_RECONCILE: "application.operation.reconcile",
  APPLICATION_OPERATION_CANCEL: "application.operation.cancel",
  APPLICATION_DECISION_RESOLVE: "application.decision.resolve",
  APPLICATION_OPERATION_RESOLVE_UNKNOWN: "application.operation.resolveUnknown",
  // Connection
  CONNECT: "connect",
  PING: "ping",
  HEALTH: "health",

  // Approvals
  APPROVAL_RESPOND: "approval.respond",
  APPROVAL_LIST: "approval.list",
  INPUT_REQUEST_LIST: "input_request.list",
  INPUT_REQUEST_RESPOND: "input_request.respond",

  // Task operations
  TASK_CREATE: "task.create",
  TASK_GET: "task.get",
  TASK_LIST: "task.list",
  TASK_EVENTS: "task.events",
  TASK_TIMELINE_PAGE: "task.timelinePage",
  TASK_EVENT_DETAIL: "task.eventDetail",
  // PACT business agents (src/electron/pact); scopes per docs/pact.md
  PACT_STATUS: "pact.status",
  PACT_SETTINGS_GET: "pact.settings.get",
  PACT_SETTINGS_UPDATE: "pact.settings.update",
  PACT_IDENTITY_SET_CREDENTIAL: "pact.identity.setCredential",
  PACT_IDENTITY_DEVICE_KEY: "pact.identity.deviceKey",
  PACT_BUSINESS_DISCOVER: "pact.business.discover",
  PACT_BUSINESS_LIST: "pact.business.list",
  PACT_CONVERSATION_GET: "pact.conversation.get",
  PACT_CONVERSATION_LIST: "pact.conversation.list",
  PACT_CONVERSATION_SEND: "pact.conversation.send",
  PACT_CONVERSATION_ACKNOWLEDGE_EVIDENCE: "pact.conversation.acknowledgeEvidence",
  PACT_AUTHORIZATION_START: "pact.authorization.start",
  PACT_AUTHORIZATION_GET: "pact.authorization.get",
  PACT_AUTHORIZATION_SIGN_IN: "pact.authorization.signIn",
  PACT_AUTHORIZATION_LIST: "pact.authorization.list",
  PACT_AUTHORIZATION_CANCEL: "pact.authorization.cancel",
  PACT_GRANT_LIST: "pact.grant.list",
  PACT_GRANT_DISCONNECT: "pact.grant.disconnect",
  PACT_RECEIPT_GET: "pact.receipt.get",
  // Work-session reliability and rollout operations
  AUTOMATION_RUNTIME_STATUS: "automation.runtime.status",
  BOT_WORK_LIST: "bot.work.list",
  BOT_METRICS_SUMMARY: "bot.metrics.summary",
  BOT_NOTIFICATION_ROUTE_GET: "bot.notification.route.get",
  BOT_NOTIFICATION_ROUTE_UPDATE: "bot.notification.route.update",
  BOT_NOTIFICATION_RETRY: "bot.notification.retry",
  BOT_NOTIFICATION_RECEIPTS: "bot.notification.receipts",
  BOT_WORK_RESULT: "bot.work.result",
  BOT_RESPONSIBILITY_ACTIVATE: "bot.responsibility.activate",
  BOT_WORK_STOP: "bot.work.stop",
  BOT_WORK_CONTROL_GET: "bot.work.control.get",
  BOT_WORK_CONTROL_STATE: "bot.work.control.state",
  BOT_RESPONSIBILITY_FUTURE_RUNS: "bot.responsibility.futureRuns",
  BOT_RESPONSIBILITY_PAUSE: "bot.responsibility.pause",
  BOT_RESPONSIBILITY_RUN: "bot.responsibility.run",
  BOT_RESPONSIBILITY_LIST: "bot.responsibility.list",
  BOT_RESPONSIBILITY_ENGINES: "bot.responsibility.engines",
  BOT_RESPONSIBILITY_PREVIEW: "bot.responsibility.preview",
  BOT_RESPONSIBILITY_CREATE: "bot.responsibility.create",
  BOT_RESPONSIBILITY_REVISE: "bot.responsibility.revise",

  WORK_SESSION_ROLLOUT_GET: "workSession.rollout.get",
  WORK_SESSION_ROLLOUT_UPDATE: "workSession.rollout.update",
  WORK_SESSION_METRICS_LIST: "workSession.metrics.list",
  WORK_SESSION_LEASES_LIST: "workSession.leases.list",
  WORK_SESSION_PROJECTION_GET: "workSession.projection.get",
  WORK_SESSION_REPLAY_EVALUATE: "workSession.replay.evaluate",
  WORK_SESSION_CONTRACT_GET: "workSession.contract.get",
  TASK_CANCEL: "task.cancel",
  TASK_SEND_MESSAGE: "task.sendMessage",
  MANAGED_AGENT_LIST: "managedAgent.list",
  MANAGED_AGENT_GET: "managedAgent.get",
  MANAGED_AGENT_CREATE: "managedAgent.create",
  MANAGED_AGENT_UPDATE: "managedAgent.update",
  MANAGED_AGENT_ARCHIVE: "managedAgent.archive",
  MANAGED_AGENT_VERSION_LIST: "managedAgent.version.list",
  MANAGED_AGENT_VERSION_GET: "managedAgent.version.get",
  MANAGED_ENVIRONMENT_LIST: "managedEnvironment.list",
  MANAGED_ENVIRONMENT_GET: "managedEnvironment.get",
  MANAGED_ENVIRONMENT_CREATE: "managedEnvironment.create",
  MANAGED_ENVIRONMENT_UPDATE: "managedEnvironment.update",
  MANAGED_ENVIRONMENT_ARCHIVE: "managedEnvironment.archive",
  MANAGED_SESSION_LIST: "managedSession.list",
  MANAGED_SESSION_GET: "managedSession.get",
  MANAGED_SESSION_CREATE: "managedSession.create",
  MANAGED_SESSION_CANCEL: "managedSession.cancel",
  MANAGED_SESSION_RESUME: "managedSession.resume",
  MANAGED_SESSION_SEND_EVENT: "managedSession.sendEvent",
  MANAGED_SESSION_EVENTS_LIST: "managedSession.events.list",
  MANAGED_SESSION_EXPORT_HANDOFF: "managedSession.exportHandoff",
  MANAGED_SESSION_IMPORT_HANDOFF: "managedSession.importHandoff",

  // Agent operations
  AGENT_WAKE: "agent.wake",
  AGENT_SEND: "agent.send",

  // System operations
  STATUS: "status",
  CONFIG_GET: "config.get",
  CONFIG_SET: "config.set",
  LLM_CONFIGURE: "llm.configure",

  // Agent security operations
  AGENT_SECURITY_STATUS: "security.status",
  AGENT_SECURITY_FINDINGS_LIST: "security.findings.list",
  AGENT_SECURITY_FINDING_UPDATE: "security.finding.update",
  AGENT_SECURITY_DECISIONS_LIST: "security.decisions.list",
  AGENT_SECURITY_DIAGNOSTICS_LIST: "security.diagnostics.list",
  AGENT_SECURITY_INVENTORY_LIST: "security.inventory.list",
  AGENT_SECURITY_INVENTORY_REFRESH: "security.inventory.refresh",
  AGENT_SECURITY_SCAN: "security.scan",
  AGENT_SECURITY_RULES_CHECK: "security.rules.check",
  AGENT_SECURITY_HOOK_STATUS: "security.hook.status",
  AGENT_SECURITY_HOOK_INSTALL: "security.hook.install",
  AGENT_SECURITY_HOOK_UNINSTALL: "security.hook.uninstall",
  AGENT_SECURITY_CASE_BUILD: "security.case.build",
  AGENT_SECURITY_CASE_VERIFY: "security.case.verify",
  AGENT_SECURITY_PRUNE: "security.prune",

  // Workspace operations
  WORKSPACE_LIST: "workspace.list",
  WORKSPACE_GET: "workspace.get",
  WORKSPACE_CREATE: "workspace.create",

  // File operations (for remote file selection)
  FILE_LIST_DIRECTORY: "file.listDirectory",

  // Browser app (the desktop app served to a web browser by this host; admin scope)
  WEB_PAIR: "web.pair",
  WEB_SIGN_IN_LINK: "web.signInLink",
  WEB_SET_ENABLED: "web.setEnabled",
  WEB_STATUS: "web.status",
  WEB_SIGN_OUT: "web.signOut",

  // Managed account operations (API-first signup/account lifecycle)
  ACCOUNT_LIST: "account.list",
  ACCOUNT_GET: "account.get",
  ACCOUNT_UPSERT: "account.upsert",
  ACCOUNT_REMOVE: "account.remove",

  // Channel operations (gateway)
  CHANNEL_LIST: "channel.list",
  CHANNEL_GET: "channel.get",
  CHANNEL_CREATE: "channel.create",
  CHANNEL_UPDATE: "channel.update",
  CHANNEL_TEST: "channel.test",
  CHANNEL_ENABLE: "channel.enable",
  CHANNEL_DISABLE: "channel.disable",
  CHANNEL_REMOVE: "channel.remove",

  // ACP (Agent Client Protocol) operations
  ACP_DISCOVER: "acp.discover",
  ACP_AGENT_GET: "acp.agent.get",
  ACP_AGENT_REGISTER: "acp.agent.register",
  ACP_AGENT_UNREGISTER: "acp.agent.unregister",
  ACP_MESSAGE_SEND: "acp.message.send",
  ACP_MESSAGE_LIST: "acp.message.list",
  ACP_TASK_CREATE: "acp.task.create",
  ACP_TASK_GET: "acp.task.get",
  ACP_TASK_LIST: "acp.task.list",
  ACP_TASK_CANCEL: "acp.task.cancel",

  // Company operations
  COMPANY_LIST: "company.list",
  COMPANY_GET: "company.get",
  COMPANY_UPDATE: "company.update",
  COMPANY_TEMPLATE_EXPORT: "company.template.export",
  COMPANY_TEMPLATE_IMPORT: "company.template.import",

  // Strategic planner operations
  PLANNER_CONFIG_GET: "planner.config.get",
  PLANNER_CONFIG_UPDATE: "planner.config.update",
  PLANNER_RUN: "planner.run",
  PLANNER_RUN_LIST: "planner.run.list",

  // Goal operations
  GOAL_LIST: "goal.list",
  GOAL_GET: "goal.get",
  GOAL_CREATE: "goal.create",
  GOAL_UPDATE: "goal.update",

  // Project operations
  PROJECT_LIST: "project.list",
  PROJECT_GET: "project.get",
  PROJECT_CREATE: "project.create",
  PROJECT_UPDATE: "project.update",
  PROJECT_WORKSPACE_LIST: "project.workspace.list",
  PROJECT_WORKSPACE_LINK: "project.workspace.link",
  PROJECT_WORKSPACE_UNLINK: "project.workspace.unlink",
  PROJECT_WORKSPACE_SET_PRIMARY: "project.workspace.setPrimary",

  // Issue operations
  ISSUE_LIST: "issue.list",
  ISSUE_GET: "issue.get",
  ISSUE_CREATE: "issue.create",
  ISSUE_UPDATE: "issue.update",
  ISSUE_COMMENT_CREATE: "issue.comment.create",
  ISSUE_COMMENT_LIST: "issue.comment.list",
  ISSUE_CHECKOUT: "issue.checkout",
  ISSUE_RELEASE: "issue.release",

  // Run operations
  RUN_LIST: "run.list",
  RUN_GET: "run.get",
  RUN_EVENTS: "run.events",

  // Cost operations
  COST_SUMMARY: "cost.summary",
  COST_BY_AGENT: "cost.byAgent",
  COST_BY_PROJECT: "cost.byProject",

  // Canvas operations (cross-device rendering)
  CANVAS_LIST: "canvas.list",
  CANVAS_GET: "canvas.get",
  CANVAS_SNAPSHOT: "canvas.snapshot",
  CANVAS_CONTENT: "canvas.content",
  CANVAS_PUSH: "canvas.push",
  CANVAS_EVAL: "canvas.eval",
  CANVAS_CHECKPOINT_SAVE: "canvas.checkpoint.save",
  CANVAS_CHECKPOINT_LIST: "canvas.checkpoint.list",
  CANVAS_CHECKPOINT_RESTORE: "canvas.checkpoint.restore",
  CANVAS_CHECKPOINT_DELETE: "canvas.checkpoint.delete",
} as const;
