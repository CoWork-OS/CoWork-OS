import { registerLiveVoiceMethods } from "../electron/control-plane/registerLiveVoiceMethods";
import { registerBotWorkControlMethods } from "../electron/control-plane/registerBotWorkControlMethods";
import { registerBotResponsibilityMethods } from "../electron/control-plane/registerBotResponsibilityMethods";
import { registerAutomationRuntimeMethods } from "../electron/control-plane/registerAutomationRuntimeMethods";
import { registerBotWorkMethods } from "../electron/control-plane/registerBotWorkMethods";
import { registerPactMethods } from "../electron/control-plane/registerPactMethods";
import { TaskRepository, WorkspaceRepository } from "../electron/database/repository-facades";
import {
  generateAndApplyTaskTitle,
  shouldGenerateTaskTitle,
} from "../electron/agent/task-title-generator";
import { ChannelRepository } from "../electron/database/repository-facades";
import {
  ApprovalRepository,
  InputRequestRepository,
} from "../electron/database/repository-facades";
import * as fs from "node:fs/promises";
import * as fsSync from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { ErrorCodes, Events, Methods } from "../electron/control-plane/protocol";
import type { ControlPlaneServer } from "../electron/control-plane/server";
import { ControlPlaneSettingsManager } from "../electron/control-plane/settings";
import { BUILTIN_ACCESS_PROFILE_IDS, type AccessProfileId } from "../shared/access-profiles";
import type { AgentConfig, ApprovalRequest, PermissionMode } from "../shared/types";
import { presentApprovalRevision } from "../electron/agent/approval-revision";
import { DEFAULT_WORKSPACE_PERMISSIONS, isTempWorkspaceId } from "../shared/types";
import type { AgentDaemon } from "../electron/agent/daemon";
import type { DatabaseManager } from "../electron/database/schema";
import type { ChannelGateway } from "../electron/gateway";
import { TaskEventRepository, TaskStore } from "../electron/database/repositories";
import { SearchProviderFactory } from "../electron/agent/search";
import {
  configureLlmFromControlPlaneParams,
  getControlPlaneLlmStatus,
} from "../electron/control-plane/llm-configure";
import {
  ManagedAccountManager,
  type ManagedAccountStatus,
  type UpsertManagedAccountInput,
} from "../electron/accounts/managed-account-manager";
import {
  getControlPlaneBindContextFromEnv,
  getEnvSettingsImportModeFromArgsOrEnv,
  isHeadlessMode,
  shouldAllowInsecureControlPlanePublicBindFromEnv,
  shouldImportEnvSettingsFromArgsOrEnv,
  shouldUseManagedDeploymentModeFromEnv,
} from "../electron/utils/runtime-mode";
import { getUserDataDir } from "../electron/utils/user-data-dir";
import { sanitizeTaskMessageParams } from "../electron/control-plane/sanitize";
import { composerFollowUpProvenance } from "../electron/agent/follow-up-provenance";
import { USER_TYPED_TASK_PROMPT } from "../electron/agent/task-prompt-provenance";
import { registerControlPlaneCoreMethods } from "../electron/control-plane/registerControlPlaneCoreMethods";
import { registerAgentSecurityMethods } from "../electron/control-plane/registerAgentSecurityMethods";
import { registerStrategicPlannerMethods } from "../electron/control-plane/registerStrategicPlannerMethods";
import { registerWorkSessionMethods } from "../electron/control-plane/registerWorkSessionMethods";
import { registerApplicationExecutionMethods } from "../electron/control-plane/registerApplicationExecutionMethods";
import { getStrategicPlannerService } from "../electron/control-plane/StrategicPlannerService";
import { resolvePathWithinRoot } from "../electron/control-plane/path-containment";
import { evaluateControlPlaneDeploymentPosture } from "../electron/control-plane/deployment-posture";
import { applyDefaultAccessProfile } from "../electron/security/access-profile-resolver";
import { PermissionSettingsManager } from "../electron/security/permission-settings-manager";
import {
  buildTaskEventDetailForTransport,
  buildTaskTimelinePageForTransport,
  sanitizeTaskEventDetailRequest,
  sanitizeTaskTimelinePageRequest,
} from "../electron/control-plane/task-event-transport";
import { TASK_EVENT_BRIDGE_ALLOWLIST } from "../electron/control-plane/task-event-bridge-contract";
import { controlPlaneStatements } from "../electron/control-plane/control-plane-statement-port";

export interface ControlPlaneMethodDeps {
  agentDaemon: AgentDaemon;
  dbManager: DatabaseManager;
  channelGateway?: ChannelGateway;
  getRoutineService?: () => import("../electron/routines/service").RoutineService | null;
}

function requireScope(client: Any, scope: "admin" | "read" | "write" | "operator"): void {
  if (!client?.hasScope?.(scope)) {
    throw { code: ErrorCodes.UNAUTHORIZED, message: `Missing required scope: ${scope}` };
  }
}

function sanitizeTaskCreateParams(params: unknown): {
  title: string;
  prompt: string;
  workspaceId: string;
  operationKey?: string;
  assignedAgentRoleId?: string;
  agentConfig?: AgentConfig;
  budgetTokens?: number;
  budgetCost?: number;
  shellAccess?: boolean;
  generateTitle?: boolean;
} {
  const p = (params ?? {}) as Any;
  if (p.generateTitle !== undefined && typeof p.generateTitle !== "boolean") {
    throw { code: ErrorCodes.INVALID_PARAMS, message: "generateTitle must be a boolean" };
  }
  const hasOperationKey = Object.prototype.hasOwnProperty.call(p, "operationKey");
  const operationKey = typeof p.operationKey === "string" ? p.operationKey.trim() : "";
  if (hasOperationKey && (!operationKey || operationKey.length > 200)) {
    throw {
      code: ErrorCodes.INVALID_PARAMS,
      message: "operationKey must contain 1..200 characters",
    };
  }
  const title = typeof p.title === "string" ? p.title.trim() : "";
  const prompt = typeof p.prompt === "string" ? p.prompt.trim() : "";
  const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId.trim() : "";
  const assignedAgentRoleId =
    typeof p.assignedAgentRoleId === "string" ? p.assignedAgentRoleId.trim() : "";
  const accessProfileId =
    typeof p.accessProfileId === "string" && p.accessProfileId.trim().length > 0
      ? (p.accessProfileId.trim() as AccessProfileId)
      : undefined;

  let permissionMode: PermissionMode | undefined;
  if (typeof p.permissionMode === "string") {
    const allowedPermissionModes = new Set<PermissionMode>([
      "default",
      "plan",
      "dangerous_only",
      "accept_edits",
      "dont_ask",
      "bypass_permissions",
    ]);
    if (!allowedPermissionModes.has(p.permissionMode as PermissionMode)) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "Invalid permissionMode" };
    }
    permissionMode = p.permissionMode as PermissionMode;
  }

  const budgetTokens =
    typeof p.budgetTokens === "number" && Number.isFinite(p.budgetTokens)
      ? Math.max(0, Math.floor(p.budgetTokens))
      : undefined;
  const budgetCost =
    typeof p.budgetCost === "number" && Number.isFinite(p.budgetCost)
      ? Math.max(0, p.budgetCost)
      : undefined;
  const shellAccess = typeof p.shellAccess === "boolean" ? p.shellAccess : undefined;

  const agentConfig: AgentConfig | undefined = (() => {
    if (!p.agentConfig || typeof p.agentConfig !== "object") {
      return accessProfileId || permissionMode
        ? {
            ...(accessProfileId ? { accessProfileId } : {}),
            ...(permissionMode ? { permissionMode } : {}),
          }
        : undefined;
    }
    return {
      ...(p.agentConfig as AgentConfig),
      ...(accessProfileId ? { accessProfileId } : {}),
      ...(permissionMode ? { permissionMode } : {}),
    };
  })();

  if (!title) throw { code: ErrorCodes.INVALID_PARAMS, message: "title is required" };
  if (!prompt) throw { code: ErrorCodes.INVALID_PARAMS, message: "prompt is required" };
  if (!workspaceId) throw { code: ErrorCodes.INVALID_PARAMS, message: "workspaceId is required" };

  return {
    title,
    prompt,
    workspaceId,
    ...(hasOperationKey ? { operationKey } : {}),
    ...(assignedAgentRoleId ? { assignedAgentRoleId } : {}),
    ...(agentConfig ? { agentConfig } : {}),
    ...(budgetTokens !== undefined ? { budgetTokens } : {}),
    ...(budgetCost !== undefined ? { budgetCost } : {}),
    ...(shellAccess !== undefined ? { shellAccess } : {}),
    ...(p.generateTitle !== undefined ? { generateTitle: p.generateTitle } : {}),
  };
}

function sanitizeTaskIdParams(params: unknown): { taskId: string } {
  const p = (params ?? {}) as Any;
  const taskId = typeof p.taskId === "string" ? p.taskId.trim() : "";
  if (!taskId) throw { code: ErrorCodes.INVALID_PARAMS, message: "taskId is required" };
  return { taskId };
}

function sanitizeApprovalRespondParams(params: unknown): {
  approvalId: string;
  approved: boolean;
  expectedRevisionHash?: string;
} {
  const p = (params ?? {}) as Any;
  const approvalId = typeof p.approvalId === "string" ? p.approvalId.trim() : "";
  const approved = p.approved;
  const expectedRevisionHash = p.expectedRevisionHash;
  if (!approvalId) throw { code: ErrorCodes.INVALID_PARAMS, message: "approvalId is required" };
  if (typeof approved !== "boolean")
    throw { code: ErrorCodes.INVALID_PARAMS, message: "approved is required (boolean)" };
  if (
    expectedRevisionHash !== undefined &&
    (typeof expectedRevisionHash !== "string" || !/^[0-9a-f]{64}$/.test(expectedRevisionHash))
  )
    throw {
      code: ErrorCodes.INVALID_PARAMS,
      message: "expectedRevisionHash must be a lowercase SHA-256 hash",
    };
  return {
    approvalId,
    approved,
    ...(expectedRevisionHash !== undefined ? { expectedRevisionHash } : {}),
  };
}

function sanitizeInputRequestListParams(params: unknown): {
  limit: number;
  offset: number;
  taskId?: string;
  status?: "pending" | "submitted" | "dismissed";
} {
  const p = (params ?? {}) as Any;
  const rawLimit =
    typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.floor(p.limit) : 100;
  const rawOffset =
    typeof p.offset === "number" && Number.isFinite(p.offset) ? Math.floor(p.offset) : 0;
  const limit = Math.min(Math.max(rawLimit, 1), 500);
  const offset = Math.max(rawOffset, 0);
  const taskId = typeof p.taskId === "string" ? p.taskId.trim() : "";
  const rawStatus = typeof p.status === "string" ? p.status.trim() : "";
  const status =
    rawStatus === "pending" || rawStatus === "submitted" || rawStatus === "dismissed"
      ? (rawStatus as "pending" | "submitted" | "dismissed")
      : undefined;
  return {
    limit,
    offset,
    ...(taskId ? { taskId } : {}),
    ...(status ? { status } : {}),
  };
}

export function sanitizeInputRequestRespondParams(params: unknown): {
  requestId: string;
  status: "submitted" | "dismissed";
  answers?: Record<string, { optionLabel?: string; otherText?: string }>;
} {
  const MAX_INPUT_REQUEST_OTHER_TEXT_LENGTH = 500000;
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const keyRegex = /^[a-z][a-z0-9_]*$/;
  const p = (params ?? {}) as Any;
  const requestId = typeof p.requestId === "string" ? p.requestId.trim() : "";
  const status = typeof p.status === "string" ? p.status.trim() : "";
  if (!requestId) throw { code: ErrorCodes.INVALID_PARAMS, message: "requestId is required" };
  if (!uuidRegex.test(requestId)) {
    throw { code: ErrorCodes.INVALID_PARAMS, message: "requestId must be a UUID" };
  }
  if (status !== "submitted" && status !== "dismissed") {
    throw {
      code: ErrorCodes.INVALID_PARAMS,
      message: "status is required and must be 'submitted' or 'dismissed'",
    };
  }
  const answers = p.answers;
  if (
    answers !== undefined &&
    (!answers || typeof answers !== "object" || Array.isArray(answers))
  ) {
    throw { code: ErrorCodes.INVALID_PARAMS, message: "answers must be an object when provided" };
  }
  let normalizedAnswers: Record<string, { optionLabel?: string; otherText?: string }> | undefined =
    undefined;
  if (answers && typeof answers === "object" && !Array.isArray(answers)) {
    normalizedAnswers = {};
    for (const [rawKey, rawValue] of Object.entries(answers as Record<string, unknown>)) {
      const key = String(rawKey || "").trim();
      if (!keyRegex.test(key)) {
        throw {
          code: ErrorCodes.INVALID_PARAMS,
          message: `answers key "${rawKey}" must match /^[a-z][a-z0-9_]*$/`,
        };
      }

      if (!rawValue || typeof rawValue !== "object" || Array.isArray(rawValue)) {
        throw {
          code: ErrorCodes.INVALID_PARAMS,
          message: `answers["${key}"] must be an object`,
        };
      }

      const value = rawValue as Record<string, unknown>;
      const optionLabelRaw = value.optionLabel;
      const otherTextRaw = value.otherText;
      const normalizedValue: { optionLabel?: string; otherText?: string } = {};

      if (optionLabelRaw !== undefined) {
        if (typeof optionLabelRaw !== "string") {
          throw {
            code: ErrorCodes.INVALID_PARAMS,
            message: `answers["${key}"].optionLabel must be a string`,
          };
        }
        const optionLabel = optionLabelRaw.trim();
        if (optionLabel.length < 1 || optionLabel.length > 200) {
          throw {
            code: ErrorCodes.INVALID_PARAMS,
            message: `answers["${key}"].optionLabel must be 1..200 chars`,
          };
        }
        normalizedValue.optionLabel = optionLabel;
      }

      if (otherTextRaw !== undefined) {
        if (typeof otherTextRaw !== "string") {
          throw {
            code: ErrorCodes.INVALID_PARAMS,
            message: `answers["${key}"].otherText must be a string`,
          };
        }
        const otherText = otherTextRaw.trim();
        if (otherText.length < 1 || otherText.length > MAX_INPUT_REQUEST_OTHER_TEXT_LENGTH) {
          throw {
            code: ErrorCodes.INVALID_PARAMS,
            message: `answers["${key}"].otherText must be 1..${MAX_INPUT_REQUEST_OTHER_TEXT_LENGTH} chars`,
          };
        }
        normalizedValue.otherText = otherText;
      }

      normalizedAnswers[key] = normalizedValue;
    }
  }
  return {
    requestId,
    status,
    ...(normalizedAnswers ? { answers: normalizedAnswers } : {}),
  };
}

function sanitizeTaskListParams(params: unknown): {
  limit: number;
  offset: number;
  workspaceId?: string;
} {
  const p = (params ?? {}) as Any;
  const rawLimit =
    typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.floor(p.limit) : 100;
  const rawOffset =
    typeof p.offset === "number" && Number.isFinite(p.offset) ? Math.floor(p.offset) : 0;
  const limit = Math.min(Math.max(rawLimit, 1), 500);
  const offset = Math.max(rawOffset, 0);
  const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId.trim() : "";
  return { limit, offset, ...(workspaceId ? { workspaceId } : {}) };
}

function sanitizeApprovalListParams(params: unknown): {
  limit: number;
  offset: number;
  taskId?: string;
} {
  const p = (params ?? {}) as Any;
  const rawLimit =
    typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.floor(p.limit) : 100;
  const rawOffset =
    typeof p.offset === "number" && Number.isFinite(p.offset) ? Math.floor(p.offset) : 0;
  const limit = Math.min(Math.max(rawLimit, 1), 500);
  const offset = Math.max(rawOffset, 0);
  const taskId = typeof p.taskId === "string" ? p.taskId.trim() : "";
  return { limit, offset, ...(taskId ? { taskId } : {}) };
}

function sanitizeTaskEventsParams(params: unknown): { taskId: string; limit: number } {
  const p = (params ?? {}) as Any;
  const { taskId } = sanitizeTaskIdParams(params);
  const rawLimit =
    typeof p.limit === "number" && Number.isFinite(p.limit) ? Math.floor(p.limit) : 200;
  const limit = Math.min(Math.max(rawLimit, 1), 2000);
  return { taskId, limit };
}

function sanitizeWorkspaceIdParams(params: unknown): { workspaceId: string } {
  const p = (params ?? {}) as Any;
  const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId.trim() : "";
  if (!workspaceId) throw { code: ErrorCodes.INVALID_PARAMS, message: "workspaceId is required" };
  return { workspaceId };
}

function sanitizeWorkspaceCreateParams(params: unknown): { name: string; path: string } {
  const p = (params ?? {}) as Any;
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const rawPath = typeof p.path === "string" ? p.path.trim() : "";
  if (!name) throw { code: ErrorCodes.INVALID_PARAMS, message: "name is required" };
  if (!rawPath) throw { code: ErrorCodes.INVALID_PARAMS, message: "path is required" };

  const home = os.homedir();
  const expanded =
    rawPath === "~" ? home : rawPath.startsWith("~/") ? path.join(home, rawPath.slice(2)) : rawPath;
  if (!path.isAbsolute(expanded)) {
    throw {
      code: ErrorCodes.INVALID_PARAMS,
      message: "path must be an absolute path (or start with ~/)",
    };
  }

  return { name, path: path.resolve(expanded) };
}

function sanitizeChannelIdParams(params: unknown): { channelId: string } {
  const p = (params ?? {}) as Any;
  const channelId = typeof p.channelId === "string" ? p.channelId.trim() : "";
  if (!channelId) throw { code: ErrorCodes.INVALID_PARAMS, message: "channelId is required" };
  return { channelId };
}

function sanitizeChannelCreateParams(params: unknown): {
  type: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  securityConfig: Record<string, unknown>;
} {
  const p = (params ?? {}) as Any;
  const type = typeof p.type === "string" ? p.type.trim() : "";
  const name = typeof p.name === "string" ? p.name.trim() : "";
  const enabled = typeof p.enabled === "boolean" ? p.enabled : false;
  const config =
    p.config && typeof p.config === "object" ? (p.config as Record<string, unknown>) : {};
  const securityConfigRaw =
    p.securityConfig && typeof p.securityConfig === "object"
      ? (p.securityConfig as Record<string, unknown>)
      : {};

  if (!type) throw { code: ErrorCodes.INVALID_PARAMS, message: "type is required" };
  if (!name) throw { code: ErrorCodes.INVALID_PARAMS, message: "name is required" };

  // Provide safe defaults for security config if not specified.
  const defaults = {
    mode: "pairing",
    pairingCodeTTL: 300,
    maxPairingAttempts: 5,
    rateLimitPerMinute: 30,
  };

  const mode = typeof securityConfigRaw.mode === "string" ? securityConfigRaw.mode : undefined;
  const normalizedMode =
    mode === "open" || mode === "allowlist" || mode === "pairing" ? mode : defaults.mode;
  const allowedUsers = Array.isArray(securityConfigRaw.allowedUsers)
    ? securityConfigRaw.allowedUsers.filter((x) => typeof x === "string")
    : undefined;

  const securityConfig = {
    ...defaults,
    ...securityConfigRaw,
    mode: normalizedMode,
    ...(allowedUsers ? { allowedUsers } : {}),
  };

  return { type, name, enabled, config, securityConfig };
}

function sanitizeChannelUpdateParams(params: unknown): {
  channelId: string;
  updates: {
    name?: string;
    config?: Record<string, unknown>;
    securityConfig?: Record<string, unknown>;
  };
} {
  const p = (params ?? {}) as Any;
  const channelId = typeof p.channelId === "string" ? p.channelId.trim() : "";
  if (!channelId) throw { code: ErrorCodes.INVALID_PARAMS, message: "channelId is required" };

  const updates: Any = {};
  if (p.name !== undefined) {
    if (typeof p.name !== "string" || !p.name.trim())
      throw { code: ErrorCodes.INVALID_PARAMS, message: "name must be a non-empty string" };
    updates.name = p.name.trim();
  }
  if (p.config !== undefined) {
    if (!p.config || typeof p.config !== "object") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "config must be an object" };
    }
    updates.config = p.config as Record<string, unknown>;
  }
  if (p.securityConfig !== undefined) {
    if (!p.securityConfig || typeof p.securityConfig !== "object") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "securityConfig must be an object" };
    }
    updates.securityConfig = p.securityConfig as Record<string, unknown>;
  }

  return { channelId, updates };
}

function sanitizeAccountListParams(params: unknown): {
  includeSecrets: boolean;
  provider?: string;
  status?: ManagedAccountStatus;
} {
  const p = (params ?? {}) as Any;
  const includeSecrets = p.includeSecrets === true;
  const provider = typeof p.provider === "string" ? p.provider.trim() : "";
  const status = typeof p.status === "string" ? p.status.trim().toLowerCase() : "";
  const allowedStatuses: ManagedAccountStatus[] = [
    "draft",
    "pending_signup",
    "pending_verification",
    "active",
    "blocked",
    "disabled",
    "error",
  ];
  const normalizedStatus = allowedStatuses.includes(status as ManagedAccountStatus)
    ? (status as ManagedAccountStatus)
    : undefined;

  return {
    includeSecrets,
    ...(provider ? { provider } : {}),
    ...(normalizedStatus ? { status: normalizedStatus } : {}),
  };
}

function sanitizeAccountGetParams(params: unknown): { accountId: string; includeSecrets: boolean } {
  const p = (params ?? {}) as Any;
  const accountId = typeof p.accountId === "string" ? p.accountId.trim() : "";
  if (!accountId) throw { code: ErrorCodes.INVALID_PARAMS, message: "accountId is required" };
  return { accountId, includeSecrets: p.includeSecrets === true };
}

function sanitizeAccountUpsertParams(params: unknown): UpsertManagedAccountInput {
  const p = (params ?? {}) as Any;

  if (!p || typeof p !== "object") {
    throw { code: ErrorCodes.INVALID_PARAMS, message: "params must be an object" };
  }

  const result: UpsertManagedAccountInput = {};

  if (typeof p.id === "string" && p.id.trim()) {
    result.id = p.id.trim();
  }
  if (typeof p.provider === "string" && p.provider.trim()) {
    result.provider = p.provider.trim();
  }
  if (p.label !== undefined) {
    if (typeof p.label !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "label must be a string" };
    }
    result.label = p.label;
  }
  if (p.status !== undefined) {
    if (typeof p.status !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "status must be a string" };
    }
    result.status = p.status as ManagedAccountStatus;
  }
  if (p.signupUrl !== undefined) {
    if (typeof p.signupUrl !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "signupUrl must be a string" };
    }
    result.signupUrl = p.signupUrl;
  }
  if (p.dashboardUrl !== undefined) {
    if (typeof p.dashboardUrl !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "dashboardUrl must be a string" };
    }
    result.dashboardUrl = p.dashboardUrl;
  }
  if (p.docsUrl !== undefined) {
    if (typeof p.docsUrl !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "docsUrl must be a string" };
    }
    result.docsUrl = p.docsUrl;
  }
  if (p.notes !== undefined) {
    if (typeof p.notes !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "notes must be a string" };
    }
    result.notes = p.notes;
  }
  if (p.lastError !== undefined) {
    if (typeof p.lastError !== "string") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "lastError must be a string" };
    }
    result.lastError = p.lastError;
  }
  if (p.lastVerifiedAt !== undefined) {
    if (typeof p.lastVerifiedAt !== "number" || !Number.isFinite(p.lastVerifiedAt)) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "lastVerifiedAt must be a number" };
    }
    result.lastVerifiedAt = p.lastVerifiedAt;
  }
  if (p.metadata !== undefined) {
    if (!p.metadata || typeof p.metadata !== "object" || Array.isArray(p.metadata)) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "metadata must be an object" };
    }
    result.metadata = p.metadata as Record<string, unknown>;
  }
  if (p.secrets !== undefined) {
    if (!p.secrets || typeof p.secrets !== "object" || Array.isArray(p.secrets)) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "secrets must be an object" };
    }
    result.secrets = p.secrets as Record<string, unknown>;
  }
  if (p.clearSecrets !== undefined) {
    if (typeof p.clearSecrets !== "boolean") {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "clearSecrets must be a boolean" };
    }
    result.clearSecrets = p.clearSecrets;
  }

  if (!result.id && !result.provider) {
    throw { code: ErrorCodes.INVALID_PARAMS, message: "provider is required for new accounts" };
  }

  return result;
}

function sanitizeAccountRemoveParams(params: unknown): { accountId: string } {
  const p = (params ?? {}) as Any;
  const accountId = typeof p.accountId === "string" ? p.accountId.trim() : "";
  if (!accountId) throw { code: ErrorCodes.INVALID_PARAMS, message: "accountId is required" };
  return { accountId };
}

function maskSecretString(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "[redacted]";
  return `${trimmed.slice(0, 2)}...${trimmed.slice(-4)}`;
}

function redactObjectSecrets(input: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (input === null || input === undefined) return input;
  if (typeof input === "string") return input;
  if (typeof input !== "object") return input;
  if (Array.isArray(input)) return input.map((x) => redactObjectSecrets(x, depth + 1));

  const obj = input as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  const secretKeyRe = /(token|secret|password|apiKey|accessKey|privateKey|signing|oauth)/i;
  for (const [k, v] of Object.entries(obj)) {
    if (secretKeyRe.test(k) && typeof v === "string") {
      out[k] = maskSecretString(v);
      continue;
    }
    out[k] = redactObjectSecrets(v, depth + 1);
  }
  return out;
}

const MAX_BROADCAST_STRING_CHARS = 2000;
const MAX_BROADCAST_ARRAY_ITEMS = 50;
const MAX_BROADCAST_OBJECT_KEYS = 50;
const MAX_BROADCAST_DEPTH = 3;
const SENSITIVE_KEY_RE = /(token|api[_-]?key|secret|password|authorization)/i;
const ALWAYS_REDACT_KEY_RE = /^(prompt|systemPrompt)$/i;

function truncateForBroadcastKey(value: string, key?: string): string {
  // Allow longer message bodies, but keep other fields short by default.
  const maxChars = key === "message" ? 12000 : MAX_BROADCAST_STRING_CHARS;
  if (value.length <= maxChars) return value;
  return value.slice(0, maxChars) + `\n\n[... truncated (${value.length} chars) ...]`;
}

function sanitizeForBroadcast(value: unknown, depth = 0, key?: string): unknown {
  if (depth > MAX_BROADCAST_DEPTH) {
    return "[... truncated ...]";
  }

  if (value === null || value === undefined) return value;
  if (typeof value === "string") return truncateForBroadcastKey(value, key);
  if (typeof value === "number" || typeof value === "boolean") return value;

  if (Array.isArray(value)) {
    const next = value
      .slice(0, MAX_BROADCAST_ARRAY_ITEMS)
      .map((item) => sanitizeForBroadcast(item, depth + 1));
    if (value.length > MAX_BROADCAST_ARRAY_ITEMS) {
      next.push(`[... ${value.length - MAX_BROADCAST_ARRAY_ITEMS} more items truncated ...]`);
    }
    return next;
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj);
    const out: Record<string, unknown> = {};

    for (const k of keys.slice(0, MAX_BROADCAST_OBJECT_KEYS)) {
      if (ALWAYS_REDACT_KEY_RE.test(k) || SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
        continue;
      }
      out[k] = sanitizeForBroadcast(obj[k], depth + 1, k);
    }

    if (keys.length > MAX_BROADCAST_OBJECT_KEYS) {
      out.__truncated_keys__ = keys.length - MAX_BROADCAST_OBJECT_KEYS;
    }

    return out;
  }

  try {
    return truncateForBroadcastKey(String(value));
  } catch {
    return "[unserializable]";
  }
}

function getCoworkVersionFromNearestPackageJson(): string | undefined {
  // Try to find a package.json by walking up from this compiled file's directory.
  // Works for both dist/electron/... and dist/daemon/... layouts.
  let dir = __dirname;
  for (let i = 0; i < 10; i++) {
    const candidate = path.join(dir, "package.json");
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const pkg = JSON.parse(fsSync.readFileSync(candidate, "utf8")) as { version?: unknown };
      const version = typeof pkg?.version === "string" ? pkg.version.trim() : "";
      if (version) return version;
    } catch {
      // ignore
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export function attachAgentDaemonTaskBridge(
  server: ControlPlaneServer,
  daemon: AgentDaemon,
): () => void {
  const unsubscribes: Array<() => void> = [];

  for (const eventType of TASK_EVENT_BRIDGE_ALLOWLIST) {
    const handler = (evt: Any) => {
      try {
        const taskId = typeof evt?.taskId === "string" ? evt.taskId : "";
        if (!taskId) return;

        const payload =
          evt?.payload && typeof evt.payload === "object" && !Array.isArray(evt.payload)
            ? ({ ...evt.payload } as Any)
            : {};

        if (eventType === "timeline_step_updated" && typeof payload?.message === "string") {
          payload.message = truncateForBroadcastKey(payload.message, "message");
        }

        if (eventType === "timeline_command_output" && typeof payload?.output === "string") {
          payload.output = truncateForBroadcastKey(payload.output, "message");
        }

        const sanitizedPayload = sanitizeForBroadcast(payload);

        server.broadcastToOperators(Events.TASK_EVENT, {
          taskId,
          type: eventType,
          payload: sanitizedPayload,
          timestamp:
            typeof evt?.timestamp === "number" && Number.isFinite(evt.timestamp)
              ? evt.timestamp
              : Date.now(),
          schemaVersion: 2,
          eventId: typeof evt?.eventId === "string" ? evt.eventId : undefined,
          seq: typeof evt?.seq === "number" ? evt.seq : undefined,
          ts: typeof evt?.ts === "number" ? evt.ts : undefined,
          status: typeof evt?.status === "string" ? evt.status : undefined,
          stepId: typeof evt?.stepId === "string" ? evt.stepId : undefined,
          groupId: typeof evt?.groupId === "string" ? evt.groupId : undefined,
          actor: typeof evt?.actor === "string" ? evt.actor : undefined,
        });
      } catch (error) {
        console.error("[ControlPlane] Failed to broadcast task event:", error);
      }
    };

    daemon.on(eventType, handler);
    unsubscribes.push(() => daemon.off(eventType, handler));
  }

  return () => {
    for (const off of unsubscribes) off();
  };
}

export function registerControlPlaneMethods(
  server: ControlPlaneServer,
  deps: ControlPlaneMethodDeps,
): void {
  const db = deps.dbManager.getDatabase();
  const taskRepo = new TaskRepository(db);
  const workspaceRepo = new WorkspaceRepository(db);
  const approvalRepo = new ApprovalRepository(db);
  const inputRequestRepo = new InputRequestRepository(db);
  const eventRepo = new TaskEventRepository(db);
  // Timeline transports read tasks with the host task-event repository (storage slice C).
  const taskStore = new TaskStore(db);
  const channelRepo = new ChannelRepository(db);
  const agentDaemon = deps.agentDaemon;
  const channelGateway = deps.channelGateway;
  const isAdminClient = (client: Any) => !!client?.hasScope?.("admin");

  registerLiveVoiceMethods({
    server,
    listTasks: () =>
      taskRepo.findByStatus([
        "pending",
        "queued",
        "planning",
        "executing",
        "paused",
        "blocked",
        "interrupted",
      ]),
  });

  const redactWorkspaceForRead = (workspace: Any) => ({
    id: workspace.id,
    name: workspace.name,
    createdAt: workspace.createdAt,
    lastUsedAt: workspace.lastUsedAt,
  });

  const redactTaskForRead = (task: Any) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    workspaceId: task.workspaceId,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
    parentTaskId: task.parentTaskId,
    agentType: task.agentType,
    depth: task.depth,
    assignedAgentRoleId: task.assignedAgentRoleId,
    boardColumn: task.boardColumn,
    priority: task.priority,
    labels: task.labels,
    dueDate: task.dueDate,
  });

  const redactChannelForRead = (channel: Any) => ({
    id: channel.id,
    type: channel.type,
    name: channel.name,
    enabled: channel.enabled,
    status: channel.status,
    botUsername: channel.botUsername,
    securityConfig: channel.securityConfig ? { mode: channel.securityConfig.mode } : undefined,
    createdAt: channel.createdAt,
    updatedAt: channel.updatedAt,
  });

  registerControlPlaneCoreMethods({
    server,
    db,
    requireScope,
  });
  registerAgentSecurityMethods({
    server,
    requireScope,
  });
  registerStrategicPlannerMethods({
    server,
    plannerService: getStrategicPlannerService(),
    requireScope,
  });
  registerBotWorkMethods({ server, db, requireScope });
  registerPactMethods({ server, agentDaemon, requireScope });
  registerBotWorkControlMethods({ server, db, agentDaemon, requireScope });
  registerBotResponsibilityMethods({
    server,
    db,
    requireScope,
    getRoutineService: deps.getRoutineService,
  });
  registerAutomationRuntimeMethods({ server, requireScope });
  registerWorkSessionMethods({
    server,
    db,
    agentDaemon,
    requireScope,
  });
  registerApplicationExecutionMethods({ server, agentDaemon, requireScope });

  // Managed Accounts (API-first signup/account lifecycle)
  server.registerMethod(Methods.ACCOUNT_LIST, async (client, params) => {
    requireScope(client, "read");
    const { includeSecrets, provider, status } = sanitizeAccountListParams(params);
    const accounts = ManagedAccountManager.list({ provider, status });
    const canIncludeSecrets = includeSecrets && isAdminClient(client);
    return {
      accounts: accounts.map((account) =>
        ManagedAccountManager.toPublicView(account, canIncludeSecrets),
      ),
    };
  });

  server.registerMethod(Methods.ACCOUNT_GET, async (client, params) => {
    requireScope(client, "read");
    const { accountId, includeSecrets } = sanitizeAccountGetParams(params);
    const account = ManagedAccountManager.getById(accountId);
    if (!account) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: `Account not found: ${accountId}` };
    }
    const canIncludeSecrets = includeSecrets && isAdminClient(client);
    return { account: ManagedAccountManager.toPublicView(account, canIncludeSecrets) };
  });

  server.registerMethod(Methods.ACCOUNT_UPSERT, async (client, params) => {
    requireScope(client, "admin");
    const validated = sanitizeAccountUpsertParams(params);

    try {
      const account = ManagedAccountManager.upsert(validated);
      return { account: ManagedAccountManager.toPublicView(account, false) };
    } catch (error: Any) {
      throw {
        code: ErrorCodes.INVALID_PARAMS,
        message: error?.message || "Invalid account payload",
      };
    }
  });

  server.registerMethod(Methods.ACCOUNT_REMOVE, async (client, params) => {
    requireScope(client, "admin");
    const { accountId } = sanitizeAccountRemoveParams(params);
    const removed = ManagedAccountManager.remove(accountId);
    return { removed };
  });

  // Workspaces
  server.registerMethod(Methods.WORKSPACE_LIST, async (client) => {
    requireScope(client, "read");
    const all = await workspaceRepo.findAll();
    const workspaces = all.filter((w) => !isTempWorkspaceId(w.id));
    return {
      workspaces: isAdminClient(client) ? workspaces : workspaces.map(redactWorkspaceForRead),
    };
  });

  server.registerMethod(Methods.WORKSPACE_GET, async (client, params) => {
    requireScope(client, "read");
    const { workspaceId } = sanitizeWorkspaceIdParams(params);
    const workspace = await workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: `Workspace not found: ${workspaceId}` };
    }
    return { workspace: isAdminClient(client) ? workspace : redactWorkspaceForRead(workspace) };
  });

  server.registerMethod(Methods.WORKSPACE_CREATE, async (client, params) => {
    requireScope(client, "admin");
    const validated = sanitizeWorkspaceCreateParams(params);

    if (await workspaceRepo.existsByPath(validated.path)) {
      throw {
        code: ErrorCodes.INVALID_PARAMS,
        message: `A workspace with path "${validated.path}" already exists`,
      };
    }

    try {
      await fs.mkdir(validated.path, { recursive: true });
    } catch (error: Any) {
      throw {
        code: ErrorCodes.METHOD_FAILED,
        message: error?.message || `Failed to create workspace directory: ${validated.path}`,
      };
    }

    const defaultPermissions = { ...DEFAULT_WORKSPACE_PERMISSIONS };

    const workspace = await workspaceRepo.create(
      validated.name,
      validated.path,
      defaultPermissions as Any,
    );
    return { workspace };
  });

  // File operations (for remote file selection)
  server.registerMethod(Methods.FILE_LIST_DIRECTORY, async (client, params) => {
    requireScope(client, "read");
    const p = (params ?? {}) as Any;
    const workspaceId = typeof p.workspaceId === "string" ? p.workspaceId.trim() : "";
    const relativePath = typeof p.path === "string" ? p.path.trim() || "." : ".";
    if (!workspaceId) throw { code: ErrorCodes.INVALID_PARAMS, message: "workspaceId is required" };

    const workspace = await workspaceRepo.findById(workspaceId);
    if (!workspace) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: `Workspace not found: ${workspaceId}` };
    }

    const resolved = resolvePathWithinRoot(workspace.path, relativePath);
    if (!resolved) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: "Path escapes workspace" };
    }

    try {
      const entries = await fs.readdir(resolved, { withFileTypes: true });
      const files = await Promise.all(
        entries.slice(0, 200).map(async (entry) => {
          try {
            const entryPath = path.join(resolved, entry.name);
            const stat = await fs.stat(entryPath);
            return {
              name: entry.name,
              type: stat.isDirectory() ? ("directory" as const) : ("file" as const),
              size: stat.isFile() ? stat.size : 0,
            };
          } catch {
            return { name: entry.name, type: "file" as const, size: 0 };
          }
        }),
      );
      return { files };
    } catch (error: Any) {
      throw {
        code: ErrorCodes.METHOD_FAILED,
        message: error?.message || `Failed to list directory: ${relativePath}`,
      };
    }
  });

  // Tasks
  server.registerMethod(Methods.TASK_CREATE, async (client, params) => {
    requireScope(client, "admin");
    const validated = sanitizeTaskCreateParams(params);

    const workspace = await workspaceRepo.findById(validated.workspaceId);
    if (!workspace) {
      throw {
        code: ErrorCodes.INVALID_PARAMS,
        message: `Workspace not found: ${validated.workspaceId}`,
      };
    }

    const hasNamedAccessProfile =
      typeof validated.agentConfig?.accessProfileId === "string" &&
      validated.agentConfig.accessProfileId.trim().length > 0;
    const compatibilityAgentConfig =
      validated.shellAccess === undefined
        ? validated.agentConfig
        : {
            ...validated.agentConfig,
            // Keep an explicit legacy shell=false as a task-level ceiling;
            // otherwise the configured named default could silently enable
            // command tools on this direct daemon entry point.
            shellAccess: validated.shellAccess,
            ...(validated.shellAccess === true && !hasNamedAccessProfile
              ? { accessProfileId: BUILTIN_ACCESS_PROFILE_IDS.askForApproval }
              : {}),
          };
    const normalizedAgentConfig = applyDefaultAccessProfile(
      compatibilityAgentConfig,
      PermissionSettingsManager.loadSettings(),
    );

    if (validated.operationKey) {
      const admitted = await agentDaemon.createTaskIdempotent({
        operationKey: validated.operationKey,
        title: validated.title,
        prompt: validated.prompt,
        workspaceId: validated.workspaceId,
        agentConfig: normalizedAgentConfig,
        budgetTokens: validated.budgetTokens,
        budgetCost: validated.budgetCost,
        source: "api",
        taskOverrides: validated.assignedAgentRoleId
          ? { assignedAgentRoleId: validated.assignedAgentRoleId }
          : undefined,
        boardColumn: validated.assignedAgentRoleId ? "todo" : undefined,
        // An admin client is the owner's own composer on another device (remote view, web UI,
        // CLI), as for task.sendMessage: the prompt is typed and may expose the admin-lane tools.
        ...USER_TYPED_TASK_PROMPT,
        requestIdentity: {
          title: validated.title,
          prompt: validated.prompt,
          workspaceId: validated.workspaceId,
          assignedAgentRoleId: validated.assignedAgentRoleId,
          agentConfig: validated.agentConfig,
          budgetTokens: validated.budgetTokens,
          budgetCost: validated.budgetCost,
          shellAccess: validated.shellAccess,
          ...(validated.generateTitle !== undefined
            ? { generateTitle: validated.generateTitle }
            : {}),
        },
        autoStart: false,
      });

      if (
        !admitted.replayed &&
        shouldGenerateTaskTitle(validated.title, validated.prompt, validated.generateTitle)
      ) {
        void generateAndApplyTaskTitle(admitted.task, validated.prompt, taskRepo, (taskId, title) =>
          agentDaemon.emitTaskTitleUpdated(taskId, title),
        );
      }

      if (!isTempWorkspaceId(validated.workspaceId)) {
        try {
          await workspaceRepo.updateLastUsedAt(validated.workspaceId);
        } catch (error) {
          console.warn("[ControlPlane] Failed to update workspace last used time:", error);
        }
      }

      try {
        await agentDaemon.startAdmittedTask(validated.operationKey, admitted.task.id);
      } catch (error: Any) {
        // A failed wake must leave the durable receipt and queued task available
        // to a same-key retry or startup queue recovery.
        throw {
          code: ErrorCodes.METHOD_FAILED,
          message: error?.message || "Failed to start admitted task. Check LLM provider settings.",
        };
      }

      return { taskId: admitted.task.id, task: admitted.task, replayed: admitted.replayed };
    }

    const task = await taskRepo.create({
      title: validated.title,
      prompt: validated.prompt,
      status: "pending",
      workspaceId: validated.workspaceId,
      assignedAgentRoleId: validated.assignedAgentRoleId,
      agentConfig: normalizedAgentConfig,
      budgetTokens: validated.budgetTokens,
      budgetCost: validated.budgetCost,
      // The owner's own composer on another device, as above.
      ...USER_TYPED_TASK_PROMPT,
    });

    if (shouldGenerateTaskTitle(validated.title, validated.prompt, validated.generateTitle)) {
      void generateAndApplyTaskTitle(task, validated.prompt, taskRepo, (taskId, title) =>
        agentDaemon.emitTaskTitleUpdated(taskId, title),
      );
    }

    const initialUpdates: Any = {};
    if (validated.assignedAgentRoleId) {
      initialUpdates.boardColumn = "todo";
    }
    if (Object.keys(initialUpdates).length > 0) {
      await taskRepo.update(task.id, initialUpdates);
      Object.assign(task, initialUpdates);
    }

    if (!isTempWorkspaceId(validated.workspaceId)) {
      try {
        await workspaceRepo.updateLastUsedAt(validated.workspaceId);
      } catch (error) {
        console.warn("[ControlPlane] Failed to update workspace last used time:", error);
      }
    }

    try {
      await agentDaemon.startTask(task);
    } catch (error: Any) {
      await taskRepo.update(task.id, {
        status: "failed",
        error: error?.message || "Failed to start task",
        completedAt: Date.now(),
      });
      throw {
        code: ErrorCodes.METHOD_FAILED,
        message: error?.message || "Failed to start task. Check LLM provider settings.",
      };
    }

    return { taskId: task.id, task };
  });

  server.registerMethod(Methods.TASK_EVENTS, async (client, params) => {
    requireScope(client, "admin");
    const { taskId, limit } = sanitizeTaskEventsParams(params);

    const all = eventRepo.findByTaskId(taskId);
    const sliced = all.slice(Math.max(all.length - limit, 0));
    const events = sliced.map((e) => ({
      id: e.id,
      taskId: e.taskId,
      timestamp: e.timestamp,
      type: e.type,
      payload: sanitizeForBroadcast(e.payload),
    }));

    return { events };
  });

  server.registerMethod(Methods.TASK_TIMELINE_PAGE, async (client, params) => {
    requireScope(client, "admin");
    const request = sanitizeTaskTimelinePageRequest(params);
    return buildTaskTimelinePageForTransport({
      request,
      taskRepo: taskStore,
      eventRepo,
      sanitizeValue: sanitizeForBroadcast,
    });
  });

  server.registerMethod(Methods.TASK_EVENT_DETAIL, async (client, params) => {
    requireScope(client, "admin");
    const request = sanitizeTaskEventDetailRequest(params);
    return buildTaskEventDetailForTransport({
      request,
      taskRepo: taskStore,
      eventRepo,
      sanitizeValue: sanitizeForBroadcast,
    });
  });

  server.registerMethod(Methods.TASK_GET, async (client, params) => {
    requireScope(client, "read");
    const { taskId } = sanitizeTaskIdParams(params);
    const task = await taskRepo.findById(taskId);
    if (!task) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: `Task not found: ${taskId}` };
    }
    return { task: isAdminClient(client) ? task : redactTaskForRead(task) };
  });

  server.registerMethod(Methods.TASK_LIST, async (client, params) => {
    requireScope(client, "read");
    const { limit, offset, workspaceId } = sanitizeTaskListParams(params);

    if (workspaceId) {
      const total = await taskRepo.countByWorkspace(workspaceId);
      const tasks = await taskRepo.findByWorkspace(workspaceId, limit, offset);
      return {
        tasks: isAdminClient(client) ? tasks : tasks.map(redactTaskForRead),
        total,
        limit,
        offset,
      };
    }

    const tasks = await taskRepo.findAll(limit, offset);
    return { tasks: isAdminClient(client) ? tasks : tasks.map(redactTaskForRead), limit, offset };
  });

  server.registerMethod(Methods.TASK_CANCEL, async (client, params) => {
    requireScope(client, "admin");
    const { taskId } = sanitizeTaskIdParams(params);
    await agentDaemon.cancelTask(taskId);
    return { ok: true };
  });

  server.registerMethod(Methods.TASK_SEND_MESSAGE, async (client, params) => {
    requireScope(client, "admin");
    const {
      taskId,
      message,
      images,
      quotedAssistantMessage,
      expectedTurnId,
      interactionMode,
      deliveryMode,
      waitForTurn,
      returnOnAccepted,
      messageId,
      permissionMode,
      accessProfileId,
      shellAccess,
      integrationMentions,
      surfaceOrigin,
    } = sanitizeTaskMessageParams(params);
    const result = await agentDaemon.sendMessage(taskId, message, images, quotedAssistantMessage, {
      ...(expectedTurnId ? { expectedTurnId } : {}),
      ...(interactionMode ? { interactionMode } : {}),
      ...(deliveryMode ? { deliveryMode } : {}),
      ...(waitForTurn ? { waitForTurn: true } : {}),
      ...(returnOnAccepted ? { returnOnAccepted: true } : {}),
      ...(messageId ? { messageId } : {}),
      ...(permissionMode ? { permissionMode } : {}),
      ...(accessProfileId ? { accessProfileId } : {}),
      ...(shellAccess !== undefined ? { shellAccess } : {}),
      ...(integrationMentions !== undefined ? { integrationMentions } : {}),
      // An admin client is the owner's composer on another device (remote view, web UI):
      // typed unless an answer surface sent it. Only typed text can expose the admin-lane tools.
      ...composerFollowUpProvenance(surfaceOrigin),
    });
    return { ok: true, ...result };
  });

  // Approvals
  server.registerMethod(Methods.APPROVAL_LIST, async (client, params) => {
    requireScope(client, "admin");
    const { limit, offset, taskId } = sanitizeApprovalListParams(params);

    const approvalRows: ApprovalRequest[] = taskId
      ? (await approvalRepo.findPendingByTaskId(taskId)).slice(offset, offset + limit)
      : await (async () => {
          const rows = (await controlPlaneStatements(db).all("api_listPendingApprovals", [
            limit,
            offset,
          ])) as Any[];
          return rows.map(
            (row) =>
              ({
                id: String(row.id ?? ""),
                taskId: String(row.task_id ?? ""),
                type: String(row.type ?? "") as ApprovalRequest["type"],
                description: String(row.description ?? ""),
                details: (() => {
                  try {
                    return row.details ? JSON.parse(String(row.details)) : {};
                  } catch {
                    return {};
                  }
                })(),
                status: String(row.status ?? "pending") as ApprovalRequest["status"],
                requestedAt: Number(row.requested_at ?? 0),
                resolvedAt: row.resolved_at ? Number(row.resolved_at) : undefined,
              }) satisfies ApprovalRequest,
          );
        })();
    const approvals = approvalRows.map((approval) => presentApprovalRevision(approval));

    const enriched = await Promise.all(
      approvals.map(async (a: Any) => {
        const t = a.taskId ? await taskRepo.findById(a.taskId) : undefined;
        return {
          ...a,
          ...(t ? { taskTitle: t.title, workspaceId: t.workspaceId, taskStatus: t.status } : {}),
          details: sanitizeForBroadcast(a.details),
        };
      }),
    );

    return { approvals: enriched };
  });

  server.registerMethod(Methods.APPROVAL_RESPOND, async (client, params) => {
    requireScope(client, "admin");
    const { approvalId, approved, expectedRevisionHash } = sanitizeApprovalRespondParams(params);
    const status = await agentDaemon.respondToApproval(
      approvalId,
      approved,
      undefined,
      undefined,
      expectedRevisionHash,
    );
    return { status };
  });

  server.registerMethod(Methods.INPUT_REQUEST_LIST, async (client, params) => {
    requireScope(client, "admin");
    const { limit, offset, taskId, status } = sanitizeInputRequestListParams(params);
    const requests = await inputRequestRepo.list({
      limit,
      offset,
      ...(taskId ? { taskId } : {}),
      ...(status ? { status } : {}),
    });
    const enriched = await Promise.all(
      requests.map(async (request) => {
        const task = request.taskId ? await taskRepo.findById(request.taskId) : undefined;
        return {
          ...request,
          ...(task
            ? { taskTitle: task.title, workspaceId: task.workspaceId, taskStatus: task.status }
            : {}),
          questions: sanitizeForBroadcast(request.questions),
          answers: sanitizeForBroadcast(request.answers),
        };
      }),
    );
    return { inputRequests: enriched };
  });

  server.registerMethod(Methods.INPUT_REQUEST_RESPOND, async (client, params) => {
    requireScope(client, "admin");
    const validated = sanitizeInputRequestRespondParams(params);
    return await agentDaemon.respondToInputRequest(validated);
  });

  // Channels (gateway)
  server.registerMethod(Methods.CHANNEL_LIST, async (client) => {
    requireScope(client, "read");
    const rows = (await controlPlaneStatements(db).all("api_listChannels", [])) as Any[];
    const channels = rows.map((row) => ({
      id: String(row.id ?? ""),
      type: String(row.type ?? ""),
      name: String(row.name ?? ""),
      enabled: row.enabled === 1,
      config: (() => {
        try {
          return row.config ? JSON.parse(String(row.config)) : {};
        } catch {
          return {};
        }
      })(),
      securityConfig: (() => {
        try {
          return row.security_config
            ? JSON.parse(String(row.security_config))
            : { mode: "pairing" };
        } catch {
          return { mode: "pairing" };
        }
      })(),
      status: String(row.status ?? ""),
      botUsername: row.bot_username ? String(row.bot_username) : undefined,
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    }));

    if (!isAdminClient(client)) {
      return { channels: channels.map(redactChannelForRead) };
    }

    return {
      channels: channels.map((c) => ({
        ...redactChannelForRead(c),
        config: redactObjectSecrets(c.config),
        securityConfig: {
          mode: c.securityConfig?.mode,
          allowedUsersCount: Array.isArray(c.securityConfig?.allowedUsers)
            ? c.securityConfig.allowedUsers.length
            : 0,
        },
      })),
    };
  });

  server.registerMethod(Methods.CHANNEL_GET, async (client, params) => {
    requireScope(client, "read");
    const { channelId } = sanitizeChannelIdParams(params);
    const row = (await controlPlaneStatements(db).get("api_getChannel", [channelId])) as Any;
    if (!row) {
      throw { code: ErrorCodes.INVALID_PARAMS, message: `Channel not found: ${channelId}` };
    }

    const channel = {
      id: String(row.id ?? ""),
      type: String(row.type ?? ""),
      name: String(row.name ?? ""),
      enabled: row.enabled === 1,
      config: (() => {
        try {
          return row.config ? JSON.parse(String(row.config)) : {};
        } catch {
          return {};
        }
      })(),
      status: String(row.status ?? ""),
      botUsername: row.bot_username ? String(row.bot_username) : undefined,
      securityConfig: (() => {
        try {
          return row.security_config
            ? JSON.parse(String(row.security_config))
            : { mode: "pairing" };
        } catch {
          return { mode: "pairing" };
        }
      })(),
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    };

    if (!isAdminClient(client)) return { channel: redactChannelForRead(channel) };

    return {
      channel: {
        ...redactChannelForRead(channel),
        config: redactObjectSecrets(channel.config),
        securityConfig: {
          mode: channel.securityConfig?.mode,
          allowedUsersCount: Array.isArray(channel.securityConfig?.allowedUsers)
            ? channel.securityConfig.allowedUsers.length
            : 0,
        },
      },
    };
  });

  server.registerMethod(Methods.CHANNEL_CREATE, async (client, params) => {
    requireScope(client, "admin");
    const validated = sanitizeChannelCreateParams(params);
    // Enforce one channel per type (router registers by type).
    const existing = (await controlPlaneStatements(db).get("api_channelIdForType", [
      validated.type,
    ])) as Any;
    if (existing?.id) {
      throw {
        code: ErrorCodes.INVALID_PARAMS,
        message: `Channel type "${validated.type}" already exists (id=${existing.id})`,
      };
    }

    const now = Date.now();
    const id = randomUUID();
    await controlPlaneStatements(db).run("api_insertChannel", [
      id,
      validated.type,
      validated.name,
      validated.enabled ? 1 : 0,
      JSON.stringify(validated.config || {}),
      JSON.stringify(validated.securityConfig || { mode: "pairing" }),
      "disconnected",
      null,
      now,
      now,
    ]);

    // If the gateway is running, optionally connect immediately when enabled.
    if (validated.enabled && channelGateway) {
      try {
        await channelGateway.enableChannel(id);
      } catch (error: Any) {
        // Keep the channel record but surface the connection error.
        await controlPlaneStatements(db).run("api_disableChannel", [
          "disconnected",
          Date.now(),
          id,
        ]);
        throw {
          code: ErrorCodes.METHOD_FAILED,
          message: error?.message || "Failed to enable channel",
        };
      }
    }

    return { channelId: id };
  });

  server.registerMethod(Methods.CHANNEL_UPDATE, async (client, params) => {
    requireScope(client, "admin");
    const { channelId, updates } = sanitizeChannelUpdateParams(params);

    if (channelGateway) {
      await channelGateway.updateChannel(channelId, updates as Any);
      return { ok: true };
    }

    // Fallback: update DB only (restart required to take effect). Unset fields keep
    // their stored value.
    if (
      updates.name === undefined &&
      updates.config === undefined &&
      updates.securityConfig === undefined
    ) {
      return { ok: true };
    }
    await controlPlaneStatements(db).run("api_updateChannelFields", [
      updates.name ?? null,
      updates.config === undefined ? null : JSON.stringify(updates.config),
      updates.securityConfig === undefined ? null : JSON.stringify(updates.securityConfig),
      Date.now(),
      channelId,
    ]);
    return { ok: true, restartRequired: true };
  });

  server.registerMethod(Methods.CHANNEL_TEST, async (client, params) => {
    requireScope(client, "admin");
    const { channelId } = sanitizeChannelIdParams(params);
    if (!channelGateway) {
      return { success: false, error: "Channel gateway not available (restart required)" };
    }
    return await channelGateway.testChannel(channelId);
  });

  server.registerMethod(Methods.CHANNEL_ENABLE, async (client, params) => {
    requireScope(client, "admin");
    const { channelId } = sanitizeChannelIdParams(params);
    if (!channelGateway) {
      await controlPlaneStatements(db).run("api_enableChannel", [Date.now(), channelId]);
      return { ok: true, restartRequired: true };
    }
    await channelGateway.enableChannel(channelId);
    return { ok: true };
  });

  server.registerMethod(Methods.CHANNEL_DISABLE, async (client, params) => {
    requireScope(client, "admin");
    const { channelId } = sanitizeChannelIdParams(params);
    if (!channelGateway) {
      await controlPlaneStatements(db).run("api_disableChannel", [
        "disconnected",
        Date.now(),
        channelId,
      ]);
      return { ok: true, restartRequired: true };
    }
    await channelGateway.disableChannel(channelId);
    return { ok: true };
  });

  server.registerMethod(Methods.CHANNEL_REMOVE, async (client, params) => {
    requireScope(client, "admin");
    const { channelId } = sanitizeChannelIdParams(params);
    if (!channelGateway) {
      await channelRepo.delete(channelId);
      return { ok: true, restartRequired: true };
    }
    await channelGateway.removeChannel(channelId);
    return { ok: true };
  });

  // LLM setup (headless-friendly credential/provider configuration).
  server.registerMethod(Methods.LLM_CONFIGURE, async (client, params) => {
    requireScope(client, "admin");
    return configureLlmFromControlPlaneParams(params);
  });

  // Config/health (sanitized; no secrets).
  server.registerMethod(Methods.CONFIG_GET, async (client) => {
    requireScope(client, "read");
    const isAdmin = isAdminClient(client);

    const allWorkspaces = (await workspaceRepo.findAll()).filter((w) => !isTempWorkspaceId(w.id));
    const workspacesForClient = isAdmin ? allWorkspaces : allWorkspaces.map(redactWorkspaceForRead);

    const taskStatusRows = (await controlPlaneStatements(db).all(
      "api_taskStatusCounts",
      [],
    )) as Array<{ status: string; count: number }>;

    const tasksByStatus: Record<string, number> = {};
    let taskTotal = 0;
    for (const row of taskStatusRows) {
      const status = String(row.status || "");
      const count = typeof row.count === "number" ? row.count : Number(row.count);
      const safeCount = Number.isFinite(count) ? count : 0;
      if (status) tasksByStatus[status] = safeCount;
      taskTotal += safeCount;
    }

    const llm = getControlPlaneLlmStatus();
    const anyLlmConfigured = llm.providers.some((p) => p.configured);
    const currentProviderConfigured =
      llm.providers.find((p) => p.type === llm.currentProvider)?.configured || false;

    const searchStatus = SearchProviderFactory.getConfigStatus();

    // Redacted unconditionally: `config.get` is gated at `read` scope, and the
    // raw settings carry `token` (the admin credential) and per-device tokens.
    // Redacting for admins too keeps the token out of `cowork doctor --json` stdout.
    //
    // The raw settings are kept separately for the deployment-posture check
    // below, which inspects the real token values; only the copy that leaves
    // this process is redacted.
    const controlPlaneSettings = ControlPlaneSettingsManager.loadSettingsWithSecrets();
    const controlPlane = redactObjectSecrets(controlPlaneSettings);
    const envImport = {
      enabled: shouldImportEnvSettingsFromArgsOrEnv(),
      mode: getEnvSettingsImportModeFromArgsOrEnv(),
    };

    const runtime = {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      electron: process.versions.electron,
      coworkVersion: getCoworkVersionFromNearestPackageJson(),
      headless: isHeadlessMode(),
      cwd: process.cwd(),
      userDataDir: getUserDataDir(),
      importEnvSettings: envImport,
    };
    const deploymentPosture = evaluateControlPlaneDeploymentPosture({
      settings: controlPlaneSettings,
      headless: runtime.headless,
      managedDeployment: shouldUseManagedDeploymentModeFromEnv(),
      bindContext: getControlPlaneBindContextFromEnv(),
      allowInsecurePublicBind: shouldAllowInsecureControlPlanePublicBindFromEnv(),
    });

    const warnings: string[] = [];
    if (deploymentPosture.status !== "ready") {
      warnings.push(...deploymentPosture.reasons);
    }
    if (allWorkspaces.length === 0) {
      warnings.push(
        "No workspaces configured. Set COWORK_BOOTSTRAP_WORKSPACE_PATH on startup or create one via workspace.create.",
      );
    }
    if (!anyLlmConfigured) {
      warnings.push(
        "No LLM provider credentials configured. Configure one via Control Plane (LLM Setup / llm.configure), or use COWORK_IMPORT_ENV_SETTINGS=1 with provider env vars and restart.",
      );
    } else if (!currentProviderConfigured) {
      warnings.push(
        `Selected LLM provider "${llm.currentProvider}" is not configured. Either switch provider or configure its credentials.`,
      );
    }
    if (!envImport.enabled && !anyLlmConfigured) {
      warnings.push(
        "Tip: enable env import with COWORK_IMPORT_ENV_SETTINGS=1 (or --import-env-settings) so provider env vars are persisted into Secure Settings at boot.",
      );
    }
    if (!searchStatus.isConfigured) {
      warnings.push(
        "No search provider configured (optional). Set TAVILY_API_KEY/BRAVE_API_KEY/SERPAPI_API_KEY if you want web search.",
      );
    }

    // Channels summary (no secrets).
    const channelRows = (await controlPlaneStatements(db).all("api_channelSummaries", [])) as Any[];
    const channels = channelRows.map((row) => ({
      id: String(row.id ?? ""),
      type: String(row.type ?? ""),
      name: String(row.name ?? ""),
      enabled: row.enabled === 1,
      status: String(row.status ?? ""),
      botUsername: row.bot_username ? String(row.bot_username) : undefined,
      securityConfig: (() => {
        try {
          return row.security_config
            ? JSON.parse(String(row.security_config))
            : { mode: "pairing" };
        } catch {
          return { mode: "pairing" };
        }
      })(),
      createdAt: Number(row.created_at ?? 0),
      updatedAt: Number(row.updated_at ?? 0),
    }));
    const channelsEnabled = channels.filter((c) => c.enabled).length;

    return {
      runtime,
      controlPlane,
      deploymentPosture,
      workspaces: { count: allWorkspaces.length, workspaces: workspacesForClient },
      tasks: { total: taskTotal, byStatus: tasksByStatus },
      channels: {
        count: channels.length,
        enabled: channelsEnabled,
        channels: channels.map(redactChannelForRead),
      },
      llm,
      search: searchStatus,
      warnings,
    };
  });

  // Basic channel sanity check: report adapters available (best-effort).
  server.registerMethod("gateway.channelsSupported", async (client) => {
    requireScope(client, "read");
    const types = [
      "telegram",
      "discord",
      "slack",
      "whatsapp",
      "imessage",
      "signal",
      "matrix",
      "mattermost",
      "line",
      "bluebubbles",
      "email",
      "whatsapp_cloud",
      "twilio_sms",
    ];
    return { types };
  });

  // Best-effort: Ensure channel settings category is initialized (legacy compatibility).
  try {
    if (channelRepo && ControlPlaneSettingsManager) {
      // no-op
    }
  } catch {
    // ignore
  }
}
