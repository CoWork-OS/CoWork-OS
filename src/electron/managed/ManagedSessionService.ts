import type Database from "better-sqlite3";
import {
  ManagedAgentRepository,
  ManagedAgentVersionRepository,
  ManagedEnvironmentRepository,
  ManagedSessionEventRepository,
  ManagedSessionRepository,
  ManagedRepository,
} from "./managed-repository-facades";
import {
  AgentRoleRepository,
  AgentTeamItemRepository,
  AgentTeamMemberRepository,
  AgentTeamRepository,
  AgentTeamRunRepository,
  AutomationProfileRepository,
} from "../agents/agent-repository-facades";
import { TaskRepository, WorkspaceRepository } from "../database/repository-facades";
import { ArtifactRepository, InputRequestRepository } from "../database/repository-facades";
import { createHash, randomUUID } from "crypto";
import * as path from "path";
import { BUILTIN_ACCESS_PROFILE_IDS, type AccessProfileId } from "../../shared/access-profiles";
import type {
  AgentConfig,
  AgentBuilderCreateRequest,
  AgentBuilderCreateResult,
  AgentBuilderConnectionRequirement,
  AgentRole,
  AgentWorkspaceMembership,
  AgentWorkspacePermissionSnapshot,
  ApprovalType,
  AgentToolRestrictions,
  ConvertAgentRoleToManagedAgentRequest,
  ConvertAutomationProfileToManagedAgentRequest,
  CreateAgentRoleRequest,
  CreateManagedAgentRoutineRequest,
  GatewayContextType,
  UpdateManagedAgentRoutineRequest,
  ManagedAgentAuditEntry,
  ManagedAgentChannelTarget,
  ManagedAgentConversionResult,
  ManagedAgentFileRef,
  ManagedAgentInsights,
  ManagedAgentLinkedRoutineRef,
  ManagedAgentApprovalPolicy,
  ManagedAgentMemoryConfig,
  ManagedAgentRoutineRecord,
  ManagedAgentRoutineTriggerConfig,
  ManagedAgentRuntimeToolCatalog,
  ManagedAgentRuntimeToolCatalogEntry,
  ManagedAgentScheduleConfig,
  ManagedAgentStudioConfig,
  ManagedAgentToolFamily,
  ManagedSessionWorkpaper,
  ManagedSessionEventType,
  OperationalAutonomyPolicy,
  Workspace,
} from "../../shared/types";
import type {
  ManagedAgent,
  ManagedAgentVersion,
  ManagedEnvironment,
  ManagedSession,
  ManagedSessionCreateInput,
  SessionHandoffExportResult,
  SessionHandoffImportResult,
  SessionHandoffReceipt,
  SessionHandoffReview,
  HandoffCheckoutSelection,
  ManagedSessionEvent,
  ManagedSessionInputContent,
  ManagedSessionRequirementCorrectionEvent,
  ManagedSessionSendEvent,
  ManagedSessionStatus,
  RequirementEvidenceManifest,
  Task,
} from "../../shared/types";
import { classifyRunOutcome } from "../../shared/run-outcome";
import { matchesRunEvent, taskRunSummaryFields } from "../../shared/run-outcome-presentation";
import { ManagedSessionRequirementCorrectionEventSchema } from "../../shared/managed-session-schemas";
import {
  ManagedSessionSuccessCriteriaSchema,
  SessionHandoffExportRequestSchema,
  SessionHandoffImportRequestSchema,
  type SessionHandoffManifest,
} from "../../shared/managed-session-schemas";
import { redactWorkSessionValue } from "../database/WorkSessionProtocolRepository";
import { TranscriptStore } from "../memory/TranscriptStore";
import { redactSecrets } from "../memory/sensitive-content";
import { assertWorkspaceFilesystemAccess } from "../security/access-profile-paths";
import {
  buildHandoffManifestBody,
  latestCommittedRevisions,
  renderHandoffImportMessage,
  reviewHandoff,
  sealHandoffManifest,
} from "./session-handoff";
import {
  collectHandoffArtifacts,
  HANDOFF_MANIFEST_FILE,
  readHandoffPackage,
  resolveHandoffPackageRoot,
  restoreHandoffArtifacts,
  writeHandoffPackage,
  type RestoredHandoffArtifact,
} from "./session-handoff-io";
import { inspectHandoffSource, inspectHandoffTarget } from "./session-handoff-checkout";
import { DesktopHandoffReceiver, handoffReceiptKey } from "./session-handoff-receiver";
import { isComputerUseToolName } from "../../shared/computer-use-contract";
import type { AgentDaemon } from "../agent/daemon";
import { handoffPackageSource } from "../agent/security/untrusted-content-source";
import type { LLMTool } from "../agent/llm/types";
import { ToolRegistry } from "../agent/tools/registry";

import { ChannelStore, TaskEventRepository } from "../database/repositories";
import { createMediaPlaybackUrl } from "../media";
import { MCPSettingsManager } from "../mcp/settings";
import { getBuiltinRegistryServer } from "../mcp/registry/MCPRegistryManager";
import { ManagedAccountManager } from "../accounts/managed-account-manager";
import { ImageGenProfileService } from "./ImageGenProfileService";
import type { WorkContextService } from "../workspaces/workspaces-repository-facades";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../security/access-profile-resolver";
import { PermissionSettingsManager } from "../security/permission-settings-manager";
import { createLogger } from "../utils/logger";
import type { RoutineService } from "../routines/service";
import type { Routine, RoutineCreate, RoutineTrigger } from "../routines/types";

const workContextLogger = createLogger("ManagedSessionWorkContext");

const TEAM_STEERING_MARKER = "\n\nTEAM USER STEERING:\n";
const MAX_TEAM_STEERING_CHARS = 20_000;

function appendTeamSteering(rootPrompt: string, message: string): string {
  const markerIndex = rootPrompt.indexOf(TEAM_STEERING_MARKER);
  const basePrompt = markerIndex >= 0 ? rootPrompt.slice(0, markerIndex) : rootPrompt;
  const previousSteering =
    markerIndex >= 0 ? rootPrompt.slice(markerIndex + TEAM_STEERING_MARKER.length) : "";
  const entries = previousSteering
    .split("\n\n---\n\n")
    .map((entry) => entry.trim())
    .filter(Boolean);
  entries.push(message.trim());

  let steering = entries.join("\n\n---\n\n");
  if (steering.length > MAX_TEAM_STEERING_CHARS) {
    steering = steering.slice(-MAX_TEAM_STEERING_CHARS).trimStart();
  }
  return `${basePrompt}${TEAM_STEERING_MARKER}${steering}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function slugifyName(value: string): string {
  const normalized = String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return normalized || "managed-agent";
}

function managedMirrorRoleBaseName(agentName: string): string {
  return `managed-${slugifyName(agentName)}`;
}

function getStudioConfig(version: ManagedAgentVersion): ManagedAgentStudioConfig | undefined {
  const metadata = isRecord(version.metadata) ? version.metadata : undefined;
  const studio = metadata?.studio;
  return isRecord(studio) ? (studio as ManagedAgentStudioConfig) : undefined;
}

function roleMirrorsManagedAgent(role: AgentRole | undefined, agentId: string): boolean {
  if (!role?.soul) return false;
  try {
    const parsed = JSON.parse(role.soul) as unknown;
    return isRecord(parsed) && parsed.managedAgentId === agentId;
  } catch {
    return false;
  }
}

function isAgentRoleNameUniqueConstraint(error: unknown): boolean {
  const code = isRecord(error) && typeof error.code === "string" ? error.code : "";
  const message =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === "string"
        ? error.message
        : String(error);
  return (
    code === "SQLITE_CONSTRAINT_UNIQUE" ||
    (code === "SQLITE_CONSTRAINT" && /UNIQUE constraint failed/i.test(message)) ||
    /UNIQUE constraint failed:\s*agent_roles\.name/i.test(message)
  );
}

function setStudioConfigMetadata(
  metadata: Record<string, unknown> | undefined,
  studio: ManagedAgentStudioConfig,
): Record<string, unknown> {
  return {
    ...metadata,
    studio,
  };
}

function listManagedFileRefs(
  fileRefs: ManagedAgentFileRef[] | undefined,
  environment: ManagedEnvironment | undefined,
): string[] {
  const fromStudio = (fileRefs || []).map((file) => file.path).filter(Boolean);
  const fromEnvironment = environment?.config.filePaths || [];
  return Array.from(new Set([...fromStudio, ...fromEnvironment]));
}

function toMemoryToolRestrictions(
  memoryConfig?: ManagedAgentMemoryConfig,
): AgentToolRestrictions | undefined {
  if (memoryConfig?.mode !== "disabled") return undefined;
  return {
    deniedTools: [
      // "Memory disabled" covers every recall and memory-write lane: the memory tools
      // and the knowledge graph. (SEC-4)
      "memory_recall",
      "memory_remember",
      "memory_forget",
      "context_recall",
      "kg_search",
      "kg_get_neighbors",
      "kg_get_subgraph",
      "kg_create_entity",
      "kg_update_entity",
      "kg_delete_entity",
      "kg_create_edge",
      "kg_delete_edge",
      "kg_invalidate_edge",
      "kg_add_observation",
    ],
  };
}

function toManagedApprovalTypes(approvalPolicy?: ManagedAgentApprovalPolicy): ApprovalType[] {
  const requested = new Set(approvalPolicy?.requireApprovalFor || []);
  const allowed = new Set<ApprovalType>();

  if (approvalPolicy?.autoApproveReadOnly !== false) {
    allowed.add("network_access");
  }
  if (!requested.has("edit spreadsheet")) {
    allowed.add("data_export");
  }
  return Array.from(allowed);
}

function toManagedAutonomyPolicy(
  approvalPolicy?: ManagedAgentApprovalPolicy,
): OperationalAutonomyPolicy | undefined {
  if (!approvalPolicy) return undefined;
  return {
    preset: "manual",
    autoApproveTypes: toManagedApprovalTypes(approvalPolicy),
    allowUserInput: true,
    pauseForRequiredDecision: true,
  };
}

function deriveCapabilities(
  templateId: string | undefined,
): import("../../shared/types").AgentCapability[] {
  if (templateId?.startsWith("finance-")) {
    return ["analyze", "research", "document"];
  }
  switch (templateId) {
    case "team-chat-qna":
    case "customer-reply-drafter":
    case "inbox-follow-up-assistant":
      return ["communicate", "research", "document"];
    case "morning-planner":
    case "chief-of-staff":
      return ["manage", "plan", "communicate"];
    case "bug-triage":
      return ["review", "analyze", "document"];
    case "research-analyst":
      return ["research", "analyze", "document"];
    default:
      return ["research", "plan", "document"];
  }
}

const MANAGED_EVENT_MAX_STRING_CHARS = 2000;
const MANAGED_EVENT_MAX_ARRAY_ITEMS = 50;
const MANAGED_EVENT_MAX_OBJECT_KEYS = 50;
const MANAGED_EVENT_MAX_DEPTH = 3;
const MANAGED_EVENT_SENSITIVE_KEY_RE = /(token|api[_-]?key|secret|password|authorization)/i;
const MANAGED_EVENT_ALWAYS_REDACT_KEY_RE = /^(prompt|systemPrompt)$/i;

export function sanitizeManagedEventPayload(value: unknown, depth = 0, key?: string): unknown {
  if (depth > MANAGED_EVENT_MAX_DEPTH) return "[... truncated ...]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const maxChars = key === "message" ? 12000 : MANAGED_EVENT_MAX_STRING_CHARS;
    if (value.length <= maxChars) return value;
    return value.slice(0, maxChars) + `\n\n[... truncated (${value.length} chars) ...]`;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) {
    const next = value
      .slice(0, MANAGED_EVENT_MAX_ARRAY_ITEMS)
      .map((item) => sanitizeManagedEventPayload(item, depth + 1));
    if (value.length > MANAGED_EVENT_MAX_ARRAY_ITEMS) {
      next.push(`[... ${value.length - MANAGED_EVENT_MAX_ARRAY_ITEMS} more items truncated ...]`);
    }
    return next;
  }
  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const keys = Object.keys(obj);
    for (const nextKey of keys.slice(0, MANAGED_EVENT_MAX_OBJECT_KEYS)) {
      if (
        MANAGED_EVENT_ALWAYS_REDACT_KEY_RE.test(nextKey) ||
        MANAGED_EVENT_SENSITIVE_KEY_RE.test(nextKey)
      ) {
        out[nextKey] = "[REDACTED]";
        continue;
      }
      out[nextKey] = sanitizeManagedEventPayload(obj[nextKey], depth + 1, nextKey);
    }
    if (keys.length > MANAGED_EVENT_MAX_OBJECT_KEYS) {
      out.__truncated_keys__ = keys.length - MANAGED_EVENT_MAX_OBJECT_KEYS;
    }
    return out;
  }
  try {
    return String(value);
  } catch {
    return "[unserializable]";
  }
}

function toManagedSessionStatus(task?: Task, hasPendingInput = false): ManagedSessionStatus {
  if (!task) return "failed";
  const outcome = classifyRunOutcome(task);
  switch (outcome.kind) {
    case "verified":
      return "completed";
    case "legacy":
      return "unverified";
    case "partial":
      return "partial_success";
    case "needs_action":
      return "needs_user_action";
    case "verification_failed":
    case "interrupted":
    case "cancelled":
    case "failed":
      return outcome.kind;
    case "waiting":
      return outcome.nextAction === "wait" &&
        (task.terminalStatus === "awaiting_verification" || task.outcomeReason === "cancelling")
        ? "running"
        : "awaiting_input";
    case "active":
      if (hasPendingInput) return "awaiting_input";
      return task.status === "executing" ? "running" : "pending";
  }
}

function mapTaskEventType(type: string): ManagedSessionEventType {
  switch (type) {
    case "assistant_message":
      return "assistant.message";
    case "tool_call":
      return "tool.call";
    case "tool_result":
      return "tool.result";
    case "input_request_created":
      return "input.requested";
    // The durable refresh publishes session.completed after checking the whole result.
    case "task_completed":
    case "follow_up_completed":
    case "task_status":
    case "task_paused":
    case "task_resumed":
    case "task_cancelled":
    case "task_interrupted":
      return "status.changed";
    case "error":
      return "session.failed";
    default:
      return "task.event.bridge";
  }
}

function normalizeManagedSessionEventPayload(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload)) return {};
  return sanitizeManagedEventPayload(payload) as Record<string, unknown>;
}

export function resolveManagedAllowedMcpTools(
  environmentConfig: Pick<ManagedEnvironment["config"], "allowedMcpServerIds">,
): string[] {
  return resolveManagedMcpToolAccess(environmentConfig).allowedTools;
}

/** Hooks for sessions created by the service itself (handoff import), not by clients. */
interface ManagedSessionCreateInternalOptions {
  resumedFromSessionId?: string;
  handoffDestination?: SessionHandoffReview["destination"];
  /** The selected destination is itself an isolated, reviewed linked worktree. */
  handoffCheckout?: boolean;
  /** Runs after the backing task and session exist and before the task starts. */
  beforeStart?: (task: Task, session: ManagedSession) => Promise<void>;
}

export interface ManagedMcpToolAccessResolution {
  allowedTools: string[];
  missingConnections: AgentBuilderConnectionRequirement[];
  hasMcpServerAllowlist: boolean;
  unresolvedToolMetadataServerIds: string[];
}

function formatMissingMcpServerLabel(serverId: string): string {
  const label = serverId
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (match) => match.toUpperCase())
    .trim();
  return label || serverId;
}

function buildMissingMcpServerRequirement(
  serverId: string,
  reason: string,
): AgentBuilderConnectionRequirement {
  return {
    id: serverId,
    kind: "mcp_server",
    label: formatMissingMcpServerLabel(serverId),
    status: "missing",
    reason,
    connectAction: {
      type: "settings",
      targetId: serverId,
      label: "Open MCP settings",
    },
  };
}

function normalizeManagedAccessProfileId(value: unknown): AccessProfileId | undefined {
  return typeof value === "string" && value.trim() ? (value.trim() as AccessProfileId) : undefined;
}

function getDefaultManagedAccessProfileId(): AccessProfileId {
  const configured = normalizeManagedAccessProfileId(
    PermissionSettingsManager.loadSettings().defaultAccessProfileId,
  );
  return configured || BUILTIN_ACCESS_PROFILE_IDS.askForApproval;
}

function isLegacyManagedShellConfig(
  config: ManagedEnvironment["config"],
): config is ManagedEnvironment["config"] & { enableShell: boolean } {
  return (
    !normalizeManagedAccessProfileId(config.accessProfileId) &&
    typeof config.enableShell === "boolean"
  );
}

function normalizeManagedEnvironmentConfig(
  config: ManagedEnvironment["config"],
): ManagedEnvironment["config"] {
  const accessProfileId = normalizeManagedAccessProfileId(config.accessProfileId);
  if (accessProfileId) return { ...config, accessProfileId };
  // Keep already-persisted legacy environments stable until they are edited.
  // Every new environment created by the UI/API has no shell toggle and gets
  // an explicit profile, so command tools are controlled by that profile.
  if (isLegacyManagedShellConfig(config)) return { ...config };
  return { ...config, accessProfileId: getDefaultManagedAccessProfileId() };
}

export function resolveManagedMcpToolAccess(
  environmentConfig: Pick<ManagedEnvironment["config"], "allowedMcpServerIds">,
): ManagedMcpToolAccessResolution {
  const serverIds = environmentConfig.allowedMcpServerIds || [];
  if (serverIds.length === 0) {
    return {
      allowedTools: [],
      missingConnections: [],
      hasMcpServerAllowlist: false,
      unresolvedToolMetadataServerIds: [],
    };
  }
  const settings = MCPSettingsManager.loadSettings();
  const prefix = settings.toolNamePrefix || "mcp_";
  const out = new Set<string>();
  const missingConnections: AgentBuilderConnectionRequirement[] = [];
  const unresolvedToolMetadataServerIds: string[] = [];
  for (const serverId of serverIds) {
    const server = MCPSettingsManager.getServer(serverId);
    const registryServer = getBuiltinRegistryServer(serverId);
    const tools =
      Array.isArray(server?.tools) && server.tools.length > 0
        ? server.tools
        : registryServer?.tools;
    if (!server && !registryServer) {
      missingConnections.push(
        buildMissingMcpServerRequirement(
          serverId,
          `This managed environment references MCP server "${serverId}", but that server is not installed or available in the built-in registry.`,
        ),
      );
      continue;
    }
    if (!Array.isArray(tools) || tools.length === 0) {
      unresolvedToolMetadataServerIds.push(serverId);
      missingConnections.push(
        buildMissingMcpServerRequirement(
          serverId,
          `This managed environment references MCP server "${serverId}", but no tool metadata is available yet.`,
        ),
      );
      continue;
    }
    for (const tool of tools) {
      if (tool?.name) out.add(`${prefix}${tool.name}`);
    }
  }
  return {
    allowedTools: Array.from(out),
    missingConnections,
    hasMcpServerAllowlist: true,
    unresolvedToolMetadataServerIds,
  };
}

function cloneWorkspaceForManagedEnvironment(
  workspace: Workspace,
  environment: ManagedEnvironment,
): Workspace {
  const accessProfileId = normalizeManagedAccessProfileId(environment.config.accessProfileId);
  if (accessProfileId) {
    const settings = PermissionSettingsManager.loadSettings();
    const profile = resolveEffectiveAccessProfile({
      task: { agentConfig: { accessProfileId } },
      workspace,
      settings,
    });
    return applyAccessProfileToWorkspace(workspace, profile);
  }

  // Compatibility for environments written before access profiles replaced
  // the separate shell flag. New environments never take this branch.
  return {
    ...workspace,
    permissions: {
      ...workspace.permissions,
      shell: Boolean(
        workspace.permissions.shell &&
        (!isLegacyManagedShellConfig(environment.config) || environment.config.enableShell),
      ),
    },
  };
}

function deriveManagedToolFamily(tool: LLMTool): ManagedAgentToolFamily | undefined {
  const toolName = tool.name;
  const capabilityTags = tool.runtime?.capabilityTags || [];

  if (toolName === "run_command" || capabilityTags.includes("shell")) return "shell";
  if (toolName.startsWith("browser_") || capabilityTags.includes("browser")) return "browser";
  if (isComputerUseToolName(toolName)) return "computer-use";
  if (
    toolName.startsWith("memory_") ||
    toolName === "context_recall" ||
    toolName.startsWith("kg_") ||
    capabilityTags.includes("memory")
  ) {
    return "memory";
  }
  if (
    toolName === "generate_image" ||
    toolName === "analyze_image" ||
    toolName === "batch_image_process" ||
    toolName.startsWith("canvas_") ||
    toolName.startsWith("visual_") ||
    toolName.startsWith("video_")
  ) {
    return "images";
  }
  if (
    toolName === "read_pdf_visual" ||
    toolName.startsWith("document_") ||
    toolName.startsWith("pdf_") ||
    toolName.startsWith("docx_")
  ) {
    return "documents";
  }
  if (
    toolName.startsWith("read_") ||
    toolName.startsWith("write_") ||
    toolName.startsWith("edit_") ||
    toolName.startsWith("list_") ||
    toolName.startsWith("get_file_") ||
    toolName.startsWith("search_files") ||
    toolName === "glob" ||
    toolName === "grep" ||
    toolName.startsWith("copy_") ||
    toolName.startsWith("rename_") ||
    toolName.startsWith("create_directory") ||
    toolName.startsWith("delete_file") ||
    toolName.startsWith("scratchpad_") ||
    toolName.startsWith("git_")
  ) {
    return "files";
  }
  if (
    toolName === "web_fetch" ||
    toolName === "web_search" ||
    toolName === "http_request" ||
    tool.runtime?.resultKind === "search"
  ) {
    return "search";
  }
  if (
    toolName.startsWith("mcp_") ||
    toolName.endsWith("_action") ||
    toolName === "voice_call" ||
    toolName.startsWith("pact_") ||
    toolName.startsWith("gmail_") ||
    toolName.startsWith("mailbox_") ||
    toolName.startsWith("channel_") ||
    toolName.startsWith("google_calendar_") ||
    toolName.startsWith("apple_calendar_") ||
    toolName.startsWith("apple_reminders_") ||
    toolName.startsWith("email_")
  ) {
    return "communication";
  }
  return undefined;
}

function toolMatchesManagedFamily(tool: LLMTool, family: ManagedAgentToolFamily): boolean {
  return deriveManagedToolFamily(tool) === family;
}

function isToolEnabledForManagedEnvironment(
  tool: LLMTool,
  environment: ManagedEnvironment,
  allowedMcpTools: Set<string>,
  hasMcpServerAllowlist: boolean,
): boolean {
  if (environment.config.enableBrowser === false && tool.name.startsWith("browser_")) {
    return false;
  }
  if (!environment.config.enableComputerUse && isComputerUseToolName(tool.name)) {
    return false;
  }
  if (tool.name.startsWith("mcp_") && hasMcpServerAllowlist && !allowedMcpTools.has(tool.name)) {
    return false;
  }
  // Command tools are a security capability of the active access profile, not
  // a second managed-agent checkbox. Tool-family selections can still narrow
  // the agent's functional surface, but they must not override the profile's
  // command-tool decision.
  if (toolMatchesManagedFamily(tool, "shell")) return true;
  const allowedFamilies = environment.config.allowedToolFamilies || [];
  if (allowedFamilies.length === 0) return true;
  return allowedFamilies.some((family) => toolMatchesManagedFamily(tool, family));
}

function deriveApprovalBehavior(
  tool: LLMTool,
  approvalType: ApprovalType | null,
  autoApproveTypes: Set<ApprovalType>,
): ManagedAgentRuntimeToolCatalogEntry["approvalBehavior"] {
  if (approvalType) {
    return autoApproveTypes.has(approvalType) ? "auto_approve" : "require_approval";
  }
  if (tool.runtime?.approvalKind === "workspace_policy") {
    return "workspace_policy";
  }
  return "no_approval";
}

function mapRuntimeToolCatalogEntry(
  tool: LLMTool,
  approvalType: ApprovalType | null,
  autoApproveTypes: Set<ApprovalType>,
  mcpServerName: string | null,
): ManagedAgentRuntimeToolCatalogEntry {
  return {
    name: tool.name,
    description: tool.description,
    readOnly: tool.runtime?.readOnly ?? false,
    approvalKind: tool.runtime?.approvalKind || "none",
    approvalType,
    approvalBehavior: deriveApprovalBehavior(tool, approvalType, autoApproveTypes),
    sideEffectLevel: tool.runtime?.sideEffectLevel || "none",
    resultKind: tool.runtime?.resultKind || "generic",
    capabilityTags: tool.runtime?.capabilityTags || [],
    exposure: tool.runtime?.exposure || "conditional",
    family: deriveManagedToolFamily(tool),
    mcpServerName,
  };
}

function safeJsonParse<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function normalizePrincipalId(value?: string): string {
  return value?.trim() || "local-user";
}

function getWorkspaceRoleRank(role: import("../../shared/types").AgentWorkspaceRole): number {
  switch (role) {
    case "viewer":
      return 0;
    case "operator":
      return 1;
    case "builder":
      return 2;
    case "publisher":
      return 3;
    case "admin":
    default:
      return 4;
  }
}

function getPermissionSnapshot(
  workspaceId: string,
  principalId: string,
  role: import("../../shared/types").AgentWorkspaceRole | undefined,
): AgentWorkspacePermissionSnapshot {
  if (!role) {
    return {
      workspaceId,
      principalId,
      role: "viewer",
      canViewAgents: false,
      canRunAgents: false,
      canResumeSessions: false,
      canAnswerApprovals: false,
      canEditDrafts: false,
      canManageEnvironments: false,
      canPublishAgents: false,
      canManageRoutines: false,
      canManageMemberships: false,
      canAuditAgents: false,
    };
  }
  const rank = getWorkspaceRoleRank(role);
  return {
    workspaceId,
    principalId,
    role,
    canViewAgents: rank >= 0,
    canRunAgents: rank >= 1,
    canResumeSessions: rank >= 1,
    canAnswerApprovals: rank >= 1,
    canEditDrafts: rank >= 2,
    canManageEnvironments: rank >= 2,
    canPublishAgents: rank >= 3,
    canManageRoutines: rank >= 3,
    canManageMemberships: rank >= 4,
    canAuditAgents: rank >= 4,
  };
}

function summarizeRoutineTrigger(trigger: ManagedAgentRoutineTriggerConfig): string {
  switch (trigger.type) {
    case "schedule":
      return trigger.cadenceMinutes ? `Every ${trigger.cadenceMinutes} min` : "Scheduled";
    case "api":
      return trigger.path ? `API: ${trigger.path}` : "API trigger";
    case "channel_event":
      return trigger.channelType || "Channel event";
    case "mailbox_event":
      return trigger.provider || "Mailbox event";
    case "github_event":
      return trigger.repository || "GitHub event";
    case "connector_event":
      return trigger.connectorId || "Connector event";
    case "manual":
    default:
      return "Manual";
  }
}

export class ManagedSessionService {
  private readonly taskRepo: TaskRepository;
  private readonly taskEventRepo: TaskEventRepository;
  private readonly workspaceRepo: WorkspaceRepository;
  private readonly artifactRepo: ArtifactRepository;
  private readonly inputRequestRepo: InputRequestRepository;
  // Slack target sync is a read-modify-write of the encrypted channel config, kept
  // synchronous on the host connection so it stays atomic.
  private readonly channelRepo: ChannelStore;
  private readonly managedAgentRepo: ManagedAgentRepository;
  // The service's own SQL (memberships, audit, routine rows), through services-domain units.
  private readonly managedRows: ManagedRepository;
  private readonly managedAgentVersionRepo: ManagedAgentVersionRepository;
  private readonly managedEnvironmentRepo: ManagedEnvironmentRepository;
  private readonly managedSessionRepo: ManagedSessionRepository;
  private readonly managedSessionEventRepo: ManagedSessionEventRepository;
  private readonly teamRepo: AgentTeamRepository;
  private readonly teamMemberRepo: AgentTeamMemberRepository;
  private readonly teamRunRepo: AgentTeamRunRepository;
  private readonly teamItemRepo: AgentTeamItemRepository;
  private readonly agentRoleRepo: AgentRoleRepository;
  private readonly automationProfileRepo: AutomationProfileRepository;
  private readonly imageGenProfileService: ImageGenProfileService;

  constructor(
    private readonly db: Database.Database,
    private readonly agentDaemon: AgentDaemon,
    private readonly options: {
      getRoutineService?: () => RoutineService | null;
      workContextService?: WorkContextService;
    } = {},
  ) {
    this.ensureGovernanceSchema();
    this.taskRepo = new TaskRepository(db);
    this.taskEventRepo = new TaskEventRepository(db);
    this.workspaceRepo = new WorkspaceRepository(db);
    this.artifactRepo = new ArtifactRepository(db);
    this.inputRequestRepo = new InputRequestRepository(db);
    this.channelRepo = new ChannelStore(db);
    this.managedAgentRepo = new ManagedAgentRepository(db);
    this.managedRows = new ManagedRepository(db);
    this.managedAgentVersionRepo = new ManagedAgentVersionRepository(db);
    this.managedEnvironmentRepo = new ManagedEnvironmentRepository(db);
    this.managedSessionRepo = new ManagedSessionRepository(db);
    this.managedSessionEventRepo = new ManagedSessionEventRepository(db);
    this.teamRepo = new AgentTeamRepository(db);
    this.teamMemberRepo = new AgentTeamMemberRepository(db);
    this.teamRunRepo = new AgentTeamRunRepository(db);
    this.teamItemRepo = new AgentTeamItemRepository(db);
    this.agentRoleRepo = new AgentRoleRepository(db);
    this.automationProfileRepo = new AutomationProfileRepository(db);
    this.imageGenProfileService = new ImageGenProfileService();
  }

  private buildReviewCheckpoints(studio?: ManagedAgentStudioConfig): string[] {
    const expected = new Set(studio?.expectedArtifacts || []);
    const checkpoints = ["source-ledger ready"];
    if (expected.has("xlsx")) checkpoints.push("model built");
    if (expected.has("pptx")) checkpoints.push("deck generated");
    if (expected.has("docx") || expected.has("pdf")) checkpoints.push("report generated");
    if (expected.has("json")) checkpoints.push("artifact manifest ready");
    return Array.from(new Set(checkpoints));
  }

  private ensureGovernanceSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_workspace_memberships (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_workspace_memberships_unique
        ON agent_workspace_memberships(workspace_id, principal_id);
      CREATE TABLE IF NOT EXISTS managed_agent_audit (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        metadata_json TEXT,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_managed_agent_audit_agent
        ON managed_agent_audit(agent_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_managed_agent_audit_workspace
        ON managed_agent_audit(workspace_id, created_at DESC);
    `);
  }

  private async resolveWorkspaceIdForAgent(agentId: string): Promise<string | undefined> {
    const detail = await this.getAgent(agentId);
    const studio = detail?.currentVersion ? getStudioConfig(detail.currentVersion) : undefined;
    const environmentId = studio?.defaultEnvironmentId;
    if (environmentId) {
      const environment = await this.getEnvironment(environmentId);
      if (environment?.config.workspaceId) return environment.config.workspaceId;
    }
    const latestSession = (await this.listSessions({ limit: 200 })).find(
      (session) => session.agentId === agentId,
    );
    return latestSession?.workspaceId;
  }

  private async getStoredWorkspaceRole(
    workspaceId: string,
    principalId = normalizePrincipalId(),
  ): Promise<import("../../shared/types").AgentWorkspaceRole | undefined> {
    // Seeding the workspace's first member and reading the role share one unit (DB6).
    const role = await this.managedRows.workspaceRole(
      workspaceId,
      principalId,
      normalizePrincipalId(),
      Date.now(),
      randomUUID(),
    );
    if (
      role === "viewer" ||
      role === "operator" ||
      role === "builder" ||
      role === "publisher" ||
      role === "admin"
    ) {
      return role;
    }
    return undefined;
  }

  private async ensureWorkspaceMembershipSeeded(workspaceId: string): Promise<void> {
    await this.managedRows.seedMembership(
      workspaceId,
      normalizePrincipalId(),
      Date.now(),
      randomUUID(),
    );
  }

  private async assertWorkspacePermission(
    workspaceId: string,
    check:
      | "canViewAgents"
      | "canRunAgents"
      | "canResumeSessions"
      | "canAnswerApprovals"
      | "canEditDrafts"
      | "canManageEnvironments"
      | "canPublishAgents"
      | "canManageRoutines"
      | "canManageMemberships"
      | "canAuditAgents",
    principalId = normalizePrincipalId(),
  ): Promise<void> {
    const snapshot = await this.getMyWorkspacePermissions(workspaceId, principalId);
    if (!snapshot[check]) {
      throw new Error(`Workspace role ${snapshot.role} does not permit ${check}`);
    }
  }

  async getMyWorkspacePermissions(
    workspaceId: string,
    _principalId = normalizePrincipalId(),
  ): Promise<AgentWorkspacePermissionSnapshot> {
    const principalId = normalizePrincipalId();
    return getPermissionSnapshot(
      workspaceId,
      principalId,
      await this.getStoredWorkspaceRole(workspaceId, principalId),
    );
  }

  async listWorkspaceMemberships(workspaceId?: string): Promise<AgentWorkspaceMembership[]> {
    if (workspaceId) {
      await this.ensureWorkspaceMembershipSeeded(workspaceId);
    } else {
      for (const workspace of await this.workspaceRepo.findAll()) {
        await this.ensureWorkspaceMembershipSeeded(workspace.id);
      }
    }
    const rows = await this.managedRows.listMembershipRows(workspaceId ?? null);
    return rows.map((row) => ({
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      principalId: String(row.principal_id),
      role: String(row.role) as import("../../shared/types").AgentWorkspaceRole,
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    }));
  }

  async updateWorkspaceMembership(input: {
    workspaceId: string;
    principalId: string;
    role: import("../../shared/types").AgentWorkspaceRole;
  }): Promise<AgentWorkspaceMembership> {
    await this.assertWorkspacePermission(input.workspaceId, "canManageMemberships");
    // Keeping the membership's id and creation time and writing it share one unit (DB6).
    const id = await this.managedRows.upsertMembership({
      workspaceId: input.workspaceId,
      principalId: input.principalId,
      role: input.role,
      now: Date.now(),
      newId: randomUUID(),
    });
    const membership = (await this.listWorkspaceMemberships(input.workspaceId)).find(
      (entry) => entry.id === id,
    );
    if (!membership) {
      throw new Error("Failed to persist workspace membership");
    }
    await this.appendAudit({
      agentId: `workspace:${input.workspaceId}`,
      workspaceId: input.workspaceId,
      action: "membership_updated",
      summary: `Updated ${input.principalId} to ${input.role}`,
      metadata: { principalId: input.principalId, role: input.role },
    });
    return membership;
  }

  async listAuditEntries(agentId: string, limit = 50): Promise<ManagedAgentAuditEntry[]> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canAuditAgents");
    const rows = await this.managedRows.listAuditRows(agentId, limit);
    return rows.map((row) => ({
      id: String(row.id),
      agentId: String(row.agent_id),
      workspaceId: String(row.workspace_id),
      actorId: String(row.actor_id),
      action: String(row.action) as ManagedAgentAuditEntry["action"],
      summary: String(row.summary),
      metadata: safeJsonParse<Record<string, unknown> | undefined>(row.metadata_json, undefined),
      createdAt: Number(row.created_at || 0),
    }));
  }

  private async appendAudit(input: {
    agentId: string;
    workspaceId: string;
    action: ManagedAgentAuditEntry["action"];
    summary: string;
    metadata?: Record<string, unknown>;
    actorId?: string;
  }): Promise<ManagedAgentAuditEntry> {
    const entry: ManagedAgentAuditEntry = {
      id: randomUUID(),
      agentId: input.agentId,
      workspaceId: input.workspaceId,
      actorId: normalizePrincipalId(input.actorId),
      action: input.action,
      summary: input.summary,
      metadata: input.metadata,
      createdAt: Date.now(),
    };
    // Awaited: callers do not report an action before its audit row is written.
    await this.managedRows.insertAudit({
      id: entry.id,
      agentId: entry.agentId,
      workspaceId: entry.workspaceId,
      actorId: entry.actorId,
      action: entry.action,
      summary: entry.summary,
      metadataJson: entry.metadata ? JSON.stringify(entry.metadata) : null,
      createdAt: entry.createdAt,
    });
    return entry;
  }

  async listAgents(params?: {
    limit?: number;
    offset?: number;
    status?: ManagedAgent["status"];
  }): Promise<ManagedAgent[]> {
    return this.managedAgentRepo.list(params);
  }

  async getAgent(
    agentId: string,
  ): Promise<{ agent: ManagedAgent; currentVersion?: ManagedAgentVersion } | undefined> {
    const agent = await this.managedAgentRepo.findById(agentId);
    if (!agent) return undefined;
    return {
      agent,
      currentVersion: await this.managedAgentVersionRepo.find(agentId, agent.currentVersion),
    };
  }

  private mapManagedAgentRoutineRow(agentId: string, row: Any): ManagedAgentRoutineRecord {
    const definition = safeJsonParse<Routine | null>(row.definition_json, null);
    const triggers = Array.isArray(definition?.triggers)
      ? (definition?.triggers as RoutineTrigger[])
      : safeJsonParse<RoutineTrigger[]>(row.triggers_json, []);
    const trigger = triggers[0];
    const executionTarget = definition?.executionTarget;
    const outputKinds = Array.isArray(definition?.outputs)
      ? definition.outputs.map((output) => output.kind)
      : ["task_only"];

    const normalizedTrigger: ManagedAgentRoutineTriggerConfig = {
      id: trigger?.id,
      type: (trigger?.type || "manual") as ManagedAgentRoutineTriggerConfig["type"],
      enabled: trigger?.enabled !== false,
      cadenceMinutes:
        trigger?.type === "schedule" && trigger.schedule?.kind === "every"
          ? Math.max(15, Math.round((trigger.schedule.everyMs || 3_600_000) / 60_000))
          : undefined,
      path: trigger?.type === "api" ? trigger.path : undefined,
      connectorId: trigger?.type === "connector_event" ? trigger.connectorId : undefined,
      changeType: trigger?.type === "connector_event" ? trigger.changeType : undefined,
      resourceUriContains:
        trigger?.type === "connector_event" ? trigger.resourceUriContains : undefined,
      channelType: trigger?.type === "channel_event" ? trigger.channelType : undefined,
      chatId: trigger?.type === "channel_event" ? trigger.chatId : undefined,
      textContains: trigger?.type === "channel_event" ? trigger.textContains : undefined,
      senderContains: trigger?.type === "channel_event" ? trigger.senderContains : undefined,
      eventType: trigger?.type === "mailbox_event" ? trigger.eventType : undefined,
      subjectContains: trigger?.type === "mailbox_event" ? trigger.subjectContains : undefined,
      provider: trigger?.type === "mailbox_event" ? trigger.provider : undefined,
      labelContains: trigger?.type === "mailbox_event" ? trigger.labelContains : undefined,
      eventName: trigger?.type === "github_event" ? trigger.eventName : undefined,
      repository: trigger?.type === "github_event" ? trigger.repository : undefined,
      action: trigger?.type === "github_event" ? trigger.action : undefined,
      ref: trigger?.type === "github_event" ? trigger.ref : undefined,
    };

    return {
      id: String(row.id),
      agentId,
      name: String(row.name || ""),
      description: row.description ? String(row.description) : undefined,
      enabled: Boolean(row.enabled),
      workspaceId: String(row.workspace_id || ""),
      environmentId:
        executionTarget?.kind === "managed_environment"
          ? executionTarget.managedEnvironmentId
          : undefined,
      trigger: normalizedTrigger,
      outputKinds,
      createdAt: Number(row.created_at || 0),
      updatedAt: Number(row.updated_at || 0),
    };
  }

  async listManagedAgentRoutines(agentId: string): Promise<ManagedAgentRoutineRecord[]> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canViewAgents");
    const rows = await this.managedRows.listRoutineRows();
    return rows
      .map((row) => {
        const definition = safeJsonParse<Routine | null>(row.definition_json, null);
        const metadata = definition?.contextBindings?.metadata || {};
        if (metadata.managedAgentId !== agentId) return null;
        return this.mapManagedAgentRoutineRow(agentId, row);
      })
      .filter((entry): entry is ManagedAgentRoutineRecord => Boolean(entry));
  }

  async buildManagedAgentRoutineDefinition(
    request: CreateManagedAgentRoutineRequest | UpdateManagedAgentRoutineRequest,
  ): Promise<{
    name?: string;
    description?: string;
    enabled?: boolean;
    workspaceId: string;
    environmentId: string;
    trigger: ManagedAgentRoutineTriggerConfig;
    instructions: string;
  }> {
    const detail = await this.getAgent(request.agentId);
    if (!detail?.agent || !detail.currentVersion) {
      throw new Error(`Managed agent not found: ${request.agentId}`);
    }
    const studio = getStudioConfig(detail.currentVersion);
    const environmentId = studio?.defaultEnvironmentId;
    if (!environmentId) {
      throw new Error(
        "Managed agent needs a default environment before routines can be configured",
      );
    }
    const environment = await this.getEnvironment(environmentId);
    if (!environment) {
      throw new Error(`Managed environment not found: ${environmentId}`);
    }
    await this.assertWorkspacePermission(environment.config.workspaceId, "canManageRoutines");
    const trigger = ("trigger" in request && request.trigger ? request.trigger : undefined) as
      | ManagedAgentRoutineTriggerConfig
      | undefined;
    if (!trigger?.type) {
      throw new Error("Routine trigger type is required");
    }
    const workflowBrief = studio?.workflowBrief?.trim();
    return {
      name: "name" in request ? request.name : undefined,
      description: "description" in request ? request.description : undefined,
      enabled: "enabled" in request ? request.enabled : undefined,
      workspaceId: environment.config.workspaceId,
      environmentId,
      trigger: {
        enabled: true,
        ...trigger,
      },
      instructions:
        workflowBrief ||
        detail.currentVersion.systemPrompt ||
        `Run the configured workflow for ${detail.agent.name}.`,
    };
  }

  private toManagedRoutinePayload(
    input: {
      name?: string;
      description?: string;
      enabled?: boolean;
      workspaceId: string;
      environmentId: string;
      trigger: ManagedAgentRoutineTriggerConfig;
      instructions: string;
    },
    agentId: string,
  ): RoutineCreate {
    const triggerId = input.trigger.id || `managed:${input.trigger.type}:${Date.now()}`;
    let trigger: RoutineTrigger;
    switch (input.trigger.type) {
      case "schedule":
        trigger = {
          id: triggerId,
          type: "schedule",
          enabled: input.trigger.enabled !== false,
          schedule: {
            kind: "every",
            everyMs: Math.max(15, input.trigger.cadenceMinutes || 60) * 60_000,
          },
        };
        break;
      case "api":
        trigger = {
          id: triggerId,
          type: "api",
          enabled: input.trigger.enabled !== false,
          path: input.trigger.path || `/agents/${agentId}`,
        };
        break;
      case "channel_event":
        trigger = {
          id: triggerId,
          type: "channel_event",
          enabled: input.trigger.enabled !== false,
          channelType: input.trigger.channelType,
          chatId: input.trigger.chatId,
          textContains: input.trigger.textContains,
          senderContains: input.trigger.senderContains,
        };
        break;
      case "mailbox_event":
        trigger = {
          id: triggerId,
          type: "mailbox_event",
          enabled: input.trigger.enabled !== false,
          eventType: input.trigger.eventType,
          subjectContains: input.trigger.subjectContains,
          provider: input.trigger.provider,
          labelContains: input.trigger.labelContains,
        };
        break;
      case "github_event":
        trigger = {
          id: triggerId,
          type: "github_event",
          enabled: input.trigger.enabled !== false,
          eventName: input.trigger.eventName,
          repository: input.trigger.repository,
          action: input.trigger.action,
          ref: input.trigger.ref,
        };
        break;
      case "connector_event":
        trigger = {
          id: triggerId,
          type: "connector_event",
          enabled: input.trigger.enabled !== false,
          connectorId: input.trigger.connectorId || "connector",
          changeType: input.trigger.changeType,
          resourceUriContains: input.trigger.resourceUriContains,
        };
        break;
      case "manual":
      default:
        trigger = {
          id: triggerId,
          type: "manual",
          enabled: input.trigger.enabled !== false,
        };
        break;
    }
    return {
      name: input.name || "Managed agent routine",
      description: input.description,
      enabled: input.enabled ?? true,
      workspaceId: input.workspaceId,
      instructions: input.instructions,
      executionTarget: {
        kind: "managed_environment",
        managedEnvironmentId: input.environmentId,
      },
      contextBindings: {
        metadata: {
          managedAgentId: agentId,
        },
      },
      triggers: [trigger],
      outputs: [{ kind: "task_only" }],
      approvalPolicy: { mode: "inherit" },
      connectorPolicy: { mode: "prefer", connectorIds: [] },
    };
  }

  private async updateCurrentStudioConfig(
    agentId: string,
    mutate: (
      studio: ManagedAgentStudioConfig,
      version: ManagedAgentVersion,
    ) => ManagedAgentStudioConfig,
  ): Promise<ManagedAgentVersion> {
    const detail = await this.getAgent(agentId);
    if (!detail?.currentVersion) {
      throw new Error(`Managed agent not found: ${agentId}`);
    }
    const currentStudio = getStudioConfig(detail.currentVersion) || {};
    const nextStudio = mutate(currentStudio, detail.currentVersion);
    const updated = await this.managedAgentVersionRepo.updateMetadata(
      detail.currentVersion.agentId,
      detail.currentVersion.version,
      setStudioConfigMetadata(detail.currentVersion.metadata, nextStudio),
    );
    return updated || detail.currentVersion;
  }

  async syncManagedAgentRoutineRefs(agentId: string): Promise<ManagedAgentLinkedRoutineRef[]> {
    const routines = await this.listManagedAgentRoutines(agentId);
    const linkedRoutines = routines.map((routine) => ({
      routineId: routine.id,
      name: routine.name,
      enabled: routine.enabled,
      triggerTypes: [routine.trigger.type],
      summary: summarizeRoutineTrigger(routine.trigger),
    }));
    await this.updateCurrentStudioConfig(agentId, (studio) => ({
      ...studio,
      routineIds: linkedRoutines.map((entry) => entry.routineId),
      linkedRoutines,
      scheduleSummary:
        linkedRoutines
          .filter((entry) => entry.enabled)
          .map((entry) => entry.summary)
          .filter(Boolean)
          .join(" · ") || undefined,
    }));
    return linkedRoutines;
  }

  private async setRoutineEnabledInDb(routineId: string, enabled: boolean): Promise<void> {
    // Reading the routine and writing its enabled state share one unit (DB6).
    await this.managedRows.setRoutineEnabled(routineId, enabled, Date.now());
  }

  private async setRoutineEnabled(routineId: string, enabled: boolean): Promise<void> {
    const routineService = this.options.getRoutineService?.() || null;
    if (routineService) {
      const updated = await routineService.update(routineId, { enabled });
      if (updated) return;
    }
    await this.setRoutineEnabledInDb(routineId, enabled);
  }

  async getRuntimeToolCatalog(agentId: string): Promise<ManagedAgentRuntimeToolCatalog> {
    const agentDetail = await this.getAgent(agentId);
    if (!agentDetail?.agent) {
      throw new Error(`Managed agent not found: ${agentId}`);
    }
    const version = agentDetail.currentVersion;
    if (!version) {
      throw new Error(
        `Managed agent version missing: ${agentId}@${agentDetail.agent.currentVersion}`,
      );
    }
    const studio = getStudioConfig(version);
    const environmentId = studio?.defaultEnvironmentId;
    if (!environmentId) {
      return {
        agentId,
        chatgpt: [],
        slack: [],
      };
    }
    const environment = await this.getEnvironment(environmentId);
    if (!environment) {
      throw new Error(`Managed environment not found: ${environmentId}`);
    }
    const workspace = await this.workspaceRepo.findById(environment.config.workspaceId);
    if (!workspace) {
      throw new Error(`Workspace not found: ${environment.config.workspaceId}`);
    }
    const managedWorkspace = cloneWorkspaceForManagedEnvironment(workspace, environment);
    const agentConfig = this.buildAgentConfig(environment, version);
    const autoApproveTypes = new Set<ApprovalType>(
      (agentConfig.autoApproveTypes || []).filter((entry): entry is ApprovalType => Boolean(entry)),
    );
    const mcpToolAccess = this.resolveMcpToolAccess(environment);
    const allowedMcpTools = new Set<string>(mcpToolAccess.allowedTools);
    const buildSurfaceCatalog = (gatewayContext?: GatewayContextType) => {
      const registry = new ToolRegistry(
        managedWorkspace,
        this.agentDaemon,
        `managed-agent-catalog:${agentId}:${gatewayContext || "chatgpt"}`,
        gatewayContext,
        agentConfig.toolRestrictions,
      );
      const tools = registry
        .getTools()
        .filter((tool) =>
          isToolEnabledForManagedEnvironment(
            tool,
            environment,
            allowedMcpTools,
            mcpToolAccess.hasMcpServerAllowlist,
          ),
        );
      return tools.map((tool) =>
        mapRuntimeToolCatalogEntry(
          tool,
          registry.getApprovalType(tool.name),
          autoApproveTypes,
          registry.getMcpServerName(tool.name),
        ),
      );
    };

    return {
      agentId,
      environmentId,
      chatgpt: buildSurfaceCatalog(),
      slack: buildSurfaceCatalog("group"),
      ...(mcpToolAccess.missingConnections.length
        ? { missingConnections: mcpToolAccess.missingConnections }
        : {}),
    };
  }

  async createAgent(input: {
    name: string;
    description?: string;
    systemPrompt: string;
    executionMode: ManagedAgentVersion["executionMode"];
    model?: ManagedAgentVersion["model"];
    runtimeDefaults?: ManagedAgentVersion["runtimeDefaults"];
    skills?: string[];
    mcpServers?: string[];
    teamTemplate?: ManagedAgentVersion["teamTemplate"];
    metadata?: Record<string, unknown>;
  }): Promise<{ agent: ManagedAgent; version: ManagedAgentVersion }> {
    const id = randomUUID();
    const agent = await this.managedAgentRepo.create({
      id,
      name: input.name,
      description: input.description,
      status: "draft",
      currentVersion: 1,
    });
    const version: ManagedAgentVersion = {
      agentId: id,
      version: 1,
      model: input.model,
      systemPrompt: input.systemPrompt,
      executionMode: input.executionMode,
      runtimeDefaults: input.runtimeDefaults,
      skills: input.skills,
      mcpServers: input.mcpServers,
      teamTemplate: input.teamTemplate,
      metadata: input.metadata,
      createdAt: Date.now(),
    };
    await this.managedAgentVersionRepo.create(version);
    const syncedVersion = await this.syncLegacyMirror(agent, version);
    const workspaceId = getStudioConfig(syncedVersion)?.defaultEnvironmentId
      ? (await this.getEnvironment(getStudioConfig(syncedVersion)?.defaultEnvironmentId || ""))
          ?.config.workspaceId
      : undefined;
    if (workspaceId) {
      await this.appendAudit({
        agentId: agent.id,
        workspaceId,
        action: "created",
        summary: `Created managed agent ${agent.name}`,
      });
    }
    return { agent, version: syncedVersion };
  }

  async createAgentFromBuilderPlan(
    request: AgentBuilderCreateRequest,
  ): Promise<AgentBuilderCreateResult> {
    const plan = request.plan;
    if (!plan?.name || !plan.instructions) {
      throw new Error("A valid builder plan is required");
    }
    const unresolvedRequirement = (plan.selectionRequirements || []).find(
      (requirement) => requirement.required && !requirement.selectedOptionId,
    );
    if (unresolvedRequirement) {
      throw new Error(
        `${unresolvedRequirement.title || "Builder choice"} must be selected before creating an agent`,
      );
    }
    const workspace = request.workspaceId
      ? await this.workspaceRepo.findById(request.workspaceId)
      : (await this.workspaceRepo.findAll())[0];
    if (!workspace) {
      throw new Error("At least one workspace is required before creating an agent");
    }

    const enabledMcpServers = new Set(
      MCPSettingsManager.getSettingsForDisplay()
        .servers.filter((server) => server.enabled)
        .map((server) => server.id),
    );
    const selectedMcpServers = Array.from(
      new Set(
        (plan.selectedMcpServers || []).filter((serverId) => enabledMcpServers.has(serverId)),
      ),
    );
    const selectedToolFamilies = Array.from(
      new Set((plan.selectedToolFamilies || []).filter((family) => family !== "shell")),
    );
    const missingConnections =
      plan.missingConnections?.length > 0
        ? plan.missingConnections
        : plan.recommendedMissingIntegrations || [];
    const approvalPolicy: ManagedAgentApprovalPolicy = {
      ...plan.approvalPolicy,
      autoApproveReadOnly: true,
      requireApprovalFor: plan.approvalPolicy?.requireApprovalFor?.length
        ? plan.approvalPolicy.requireApprovalFor
        : [
            "send email",
            "post message",
            "edit spreadsheet",
            "create calendar event",
            "file external ticket",
          ],
    };
    const scheduleConfig: ManagedAgentScheduleConfig = plan.scheduleConfig || {
      enabled: false,
      mode: "manual",
    };

    const environment = await this.createEnvironment({
      name: `${plan.name} Environment`,
      config: {
        workspaceId: workspace.id,
        accessProfileId:
          normalizeManagedAccessProfileId(plan.accessProfileId) ||
          getDefaultManagedAccessProfileId(),
        enableBrowser: plan.enableBrowser !== false,
        enableComputerUse: plan.enableComputerUse,
        allowedMcpServerIds: selectedMcpServers,
        skillPackIds: plan.selectedSkills || [],
        allowedToolFamilies: selectedToolFamilies,
      },
    });
    const studio: ManagedAgentStudioConfig = {
      templateId: plan.templateId,
      workflowBrief: plan.workflowBrief || plan.sourcePrompt,
      appearance: {
        icon: plan.icon,
        color: plan.color,
      },
      subtitle: plan.subtitle || "Private in CoWork OS",
      instructions: {
        operatingNotes: plan.operatingNotes,
      },
      starterPrompts: plan.starterPrompts || [],
      builderPlan: plan,
      missingConnections,
      skills: plan.selectedSkills || [],
      apps: {
        mcpServers: selectedMcpServers,
        allowedToolFamilies: selectedToolFamilies,
      },
      memoryConfig: plan.memoryConfig || { mode: "default", sources: ["workspace"] },
      channelTargets: [],
      scheduleConfig,
      approvalPolicy,
      sharing: {
        visibility: "private",
        ownerLabel: "You",
      },
      deployment: {
        surfaces: ["chatgpt"],
      },
      defaultEnvironmentId: environment.id,
      requiredConnectorIds: missingConnections
        .filter((connection) => connection.kind !== "channel")
        .map((connection) => connection.id),
    };

    const created = await this.createAgent({
      name: plan.name,
      description: plan.description,
      systemPrompt: plan.instructions,
      executionMode: "solo",
      skills: plan.selectedSkills || [],
      mcpServers: selectedMcpServers,
      runtimeDefaults: {
        autonomousMode: true,
        allowUserInput: true,
        webSearchMode: "live",
      },
      metadata: { studio },
    });

    const routinePlans =
      plan.routines?.length > 0
        ? plan.routines
        : [
            {
              name: `${plan.name} manual run`,
              description: plan.workflowBrief || plan.sourcePrompt,
              enabled: true,
              trigger: { type: "manual" as const, enabled: true },
            },
          ];
    const routineDrafts: CreateManagedAgentRoutineRequest[] = routinePlans
      .filter((routine) => routine.trigger.type !== "schedule" || scheduleConfig.enabled)
      .map((routine) => ({
        agentId: created.agent.id,
        name: routine.name,
        description: routine.description,
        enabled: routine.enabled,
        trigger: routine.trigger,
      }));

    const routineService = this.options.getRoutineService?.() || null;
    if (routineService) {
      for (const draft of routineDrafts) {
        const prepared = await this.buildManagedAgentRoutineDefinition(draft);
        await routineService.create(this.toManagedRoutinePayload(prepared, draft.agentId));
      }
      await this.syncManagedAgentRoutineRefs(created.agent.id);
    }

    if (request.activate !== false) {
      await this.publishAgent(created.agent.id);
    }

    const detail = await this.getAgent(created.agent.id);
    if (!detail?.currentVersion) {
      throw new Error(
        `Managed agent version missing: ${created.agent.id}@${created.agent.currentVersion}`,
      );
    }
    return {
      agent: detail.agent,
      version: detail.currentVersion,
      environment,
      routines: await this.listManagedAgentRoutines(created.agent.id),
    };
  }

  async updateAgent(
    agentId: string,
    input: {
      name?: string;
      description?: string;
      systemPrompt?: string;
      executionMode?: ManagedAgentVersion["executionMode"];
      model?: ManagedAgentVersion["model"];
      runtimeDefaults?: ManagedAgentVersion["runtimeDefaults"];
      skills?: string[];
      mcpServers?: string[];
      teamTemplate?: ManagedAgentVersion["teamTemplate"];
      metadata?: Record<string, unknown>;
    },
  ): Promise<{ agent: ManagedAgent; version: ManagedAgentVersion }> {
    const existing = await this.managedAgentRepo.findById(agentId);
    if (!existing) throw new Error(`Managed agent not found: ${agentId}`);
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) {
      await this.assertWorkspacePermission(workspaceId, "canEditDrafts");
    }
    const currentVersion = await this.managedAgentVersionRepo.find(
      agentId,
      existing.currentVersion,
    );
    if (!currentVersion) {
      throw new Error(`Managed agent version missing: ${agentId}@${existing.currentVersion}`);
    }
    const nextVersion = existing.currentVersion + 1;
    const agent = await this.managedAgentRepo.update(agentId, {
      name: input.name,
      description: input.description,
      currentVersion: nextVersion,
    });
    if (!agent) throw new Error(`Managed agent not found: ${agentId}`);
    const version: ManagedAgentVersion = {
      agentId,
      version: nextVersion,
      model: input.model ?? currentVersion.model,
      systemPrompt: input.systemPrompt ?? currentVersion.systemPrompt,
      executionMode: input.executionMode ?? currentVersion.executionMode,
      runtimeDefaults: input.runtimeDefaults ?? currentVersion.runtimeDefaults,
      skills: input.skills ?? currentVersion.skills,
      mcpServers: input.mcpServers ?? currentVersion.mcpServers,
      teamTemplate: input.teamTemplate ?? currentVersion.teamTemplate,
      metadata: input.metadata ?? currentVersion.metadata,
      createdAt: Date.now(),
    };
    await this.managedAgentVersionRepo.create(version);
    const syncedVersion = await this.syncLegacyMirror(
      agent,
      version,
      getStudioConfig(currentVersion),
    );
    if (workspaceId) {
      await this.appendAudit({
        agentId,
        workspaceId,
        action: "updated",
        summary: `Updated managed agent ${agent.name}`,
      });
    }
    return { agent, version: syncedVersion };
  }

  async archiveAgent(agentId: string): Promise<ManagedAgent | undefined> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canPublishAgents");
    const agent = await this.managedAgentRepo.update(agentId, { status: "archived" });
    if (!agent) return undefined;
    const routines = await this.listManagedAgentRoutines(agentId);
    for (const routine of routines) {
      await this.setRoutineEnabled(routine.id, false);
    }
    const detail = await this.getAgent(agentId);
    if (detail?.currentVersion) {
      await this.syncLegacyMirror(
        agent,
        detail.currentVersion,
        getStudioConfig(detail.currentVersion),
      );
    }
    if (workspaceId) {
      await this.appendAudit({
        agentId,
        workspaceId,
        action: "archived",
        summary: `Archived managed agent ${agent.name}`,
      });
    }
    await this.syncManagedAgentRoutineRefs(agentId);
    return agent;
  }

  async publishAgent(agentId: string): Promise<ManagedAgent | undefined> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canPublishAgents");
    const agent = await this.managedAgentRepo.update(agentId, { status: "active" });
    if (!agent) return undefined;
    const detail = await this.getAgent(agentId);
    const studio = detail?.currentVersion ? getStudioConfig(detail.currentVersion) : undefined;
    for (const routine of await this.listManagedAgentRoutines(agentId)) {
      await this.setRoutineEnabled(routine.id, routine.trigger.enabled !== false);
    }
    if (detail?.currentVersion) {
      await this.syncLegacyMirror(agent, detail.currentVersion, studio);
    }
    if (workspaceId) {
      await this.appendAudit({
        agentId,
        workspaceId,
        action: "published",
        summary: `Published managed agent ${agent.name}`,
      });
    }
    await this.syncManagedAgentRoutineRefs(agentId);
    return agent;
  }

  async suspendAgent(agentId: string): Promise<ManagedAgent | undefined> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canPublishAgents");
    const agent = await this.managedAgentRepo.update(agentId, { status: "suspended" });
    if (!agent) return undefined;
    const detail = await this.getAgent(agentId);
    const currentVersion = detail?.currentVersion;
    const studio = currentVersion ? getStudioConfig(currentVersion) : undefined;
    for (const routine of await this.listManagedAgentRoutines(agentId)) {
      await this.setRoutineEnabled(routine.id, false);
    }
    if (currentVersion) {
      await this.syncLegacyMirror(agent, currentVersion, studio);
    }
    if (workspaceId) {
      await this.appendAudit({
        agentId,
        workspaceId,
        action: "suspended",
        summary: `Suspended managed agent ${agent.name}`,
      });
    }
    await this.syncManagedAgentRoutineRefs(agentId);
    return agent;
  }

  async listAgentVersions(agentId: string): Promise<ManagedAgentVersion[]> {
    return this.managedAgentVersionRepo.list(agentId);
  }

  async getAgentVersion(
    agentId: string,
    version: number,
  ): Promise<ManagedAgentVersion | undefined> {
    return this.managedAgentVersionRepo.find(agentId, version);
  }

  async listEnvironments(params?: {
    limit?: number;
    offset?: number;
    status?: ManagedEnvironment["status"];
  }): Promise<ManagedEnvironment[]> {
    return this.managedEnvironmentRepo.list(params);
  }

  async getEnvironment(environmentId: string): Promise<ManagedEnvironment | undefined> {
    return this.managedEnvironmentRepo.findById(environmentId);
  }

  async createEnvironment(input: {
    name: string;
    kind?: ManagedEnvironment["kind"];
    config: ManagedEnvironment["config"];
  }): Promise<ManagedEnvironment> {
    const config = normalizeManagedEnvironmentConfig(input.config);
    if (!(await this.workspaceRepo.findById(config.workspaceId))) {
      throw new Error(`Workspace not found: ${config.workspaceId}`);
    }
    await this.assertWorkspacePermission(config.workspaceId, "canManageEnvironments");
    this.validateManagedAccountRefs(config.managedAccountRefs);
    return this.managedEnvironmentRepo.create({
      id: randomUUID(),
      name: input.name,
      kind: input.kind || "cowork_local",
      revision: 1,
      status: "active",
      config,
    });
  }

  async updateEnvironment(
    environmentId: string,
    input: { name?: string; config?: ManagedEnvironment["config"] },
  ): Promise<ManagedEnvironment | undefined> {
    const existing = await this.managedEnvironmentRepo.findById(environmentId);
    if (!existing) return undefined;
    const nextConfig = input.config
      ? normalizeManagedEnvironmentConfig({ ...existing.config, ...input.config })
      : undefined;
    if (nextConfig?.workspaceId && !(await this.workspaceRepo.findById(nextConfig.workspaceId))) {
      throw new Error(`Workspace not found: ${nextConfig.workspaceId}`);
    }
    await this.assertWorkspacePermission(
      nextConfig?.workspaceId || existing.config.workspaceId,
      "canManageEnvironments",
    );
    this.validateManagedAccountRefs(nextConfig?.managedAccountRefs);
    return this.managedEnvironmentRepo.update(environmentId, {
      name: input.name,
      config: nextConfig,
      revision: existing.revision + 1,
    });
  }

  async archiveEnvironment(environmentId: string): Promise<ManagedEnvironment | undefined> {
    const existing = await this.managedEnvironmentRepo.findById(environmentId);
    if (!existing) return undefined;
    await this.assertWorkspacePermission(existing.config.workspaceId, "canManageEnvironments");
    return this.managedEnvironmentRepo.update(environmentId, { status: "archived" });
  }

  async createSession(
    input: ManagedSessionCreateInput,
    internal: ManagedSessionCreateInternalOptions = {},
  ): Promise<ManagedSession> {
    const criteriaResult =
      input.successCriteria === undefined
        ? undefined
        : ManagedSessionSuccessCriteriaSchema.safeParse(input.successCriteria);
    if (criteriaResult && !criteriaResult.success) {
      throw new Error("Invalid managed session success criteria");
    }
    const successCriteria = criteriaResult?.success ? criteriaResult.data : undefined;
    const agent = await this.managedAgentRepo.findById(input.agentId);
    if (!agent) throw new Error(`Managed agent not found: ${input.agentId}`);
    if (agent.status === "suspended") {
      throw new Error(`Managed agent is suspended and cannot be run: ${agent.name}`);
    }
    if (agent.status === "archived") {
      throw new Error(`Managed agent is archived and cannot be run: ${agent.name}`);
    }
    const version = await this.managedAgentVersionRepo.find(agent.id, agent.currentVersion);
    if (!version)
      throw new Error(`Managed agent version missing: ${agent.id}@${agent.currentVersion}`);
    const environment = await this.managedEnvironmentRepo.findById(input.environmentId);
    if (!environment) throw new Error(`Managed environment not found: ${input.environmentId}`);
    const workspace = await this.workspaceRepo.findById(environment.config.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${environment.config.workspaceId}`);
    await this.assertWorkspacePermission(environment.config.workspaceId, "canRunAgents");

    const destination = internal.handoffDestination;
    if (
      destination &&
      (environment.status !== "active" ||
        workspace.id !== destination.workspaceId ||
        environment.id !== destination.environmentId ||
        environment.revision !== destination.environmentRevision ||
        agent.id !== destination.agentId ||
        version.version !== destination.agentVersion)
    ) {
      throw new Error("The handoff destination changed. Review the files again before continuing.");
    }

    const now = Date.now();
    const surface = input.surface || "runtime";
    const backingTaskSource: Task["source"] =
      surface === "agent_panel" ? "managed_agent_panel" : "manual";
    const userPrompt = await this.materializeContent(input.initialEvent?.content || []);
    const mcpToolAccess = this.resolveMcpToolAccess(environment);
    if (mcpToolAccess.unresolvedToolMetadataServerIds.length > 0) {
      throw new Error(
        `Cannot safely enforce the managed MCP allowlist because tool metadata is unavailable for: ${mcpToolAccess.unresolvedToolMetadataServerIds.join(", ")}`,
      );
    }
    const baseAgentConfig = this.buildAgentConfig(environment, version);
    if (internal.handoffCheckout) {
      if (baseAgentConfig.requireWorktree || version.executionMode !== "solo")
        throw new Error(
          "Choose a solo agent that can use the reviewed destination worktree directly.",
        );
      // Automatic creation here would silently switch to another checkout without the edits.
      baseAgentConfig.worktreeMode = "local";
    }
    const missingConnections = mcpToolAccess.missingConnections;
    const effectivePrompt = this.composeRootPrompt(version, userPrompt, missingConnections);
    const studio = getStudioConfig(version);
    const sessionTemplatePayload = {
      selectedTemplate: studio?.templateId,
      requiredPackIds: studio?.requiredPackIds || [],
      requiredConnectorIds: studio?.requiredConnectorIds || [],
      artifactManifest: {
        expectedArtifacts: studio?.expectedArtifacts || [],
      },
      reviewCheckpoints: this.buildReviewCheckpoints(studio),
      approvalPauses: studio?.approvalPolicy?.requireApprovalFor || [],
      missingConnections: [...(studio?.missingConnections || []), ...missingConnections],
    };

    if (version.executionMode === "team") {
      const task = await this.taskRepo.create({
        title: input.title,
        prompt: effectivePrompt,
        rawPrompt: effectivePrompt,
        userPrompt: userPrompt || effectivePrompt,
        status: "pending",
        source: backingTaskSource,
        workspaceId: environment.config.workspaceId,
        agentConfig: baseAgentConfig,
        ...(successCriteria ? { successCriteria } : {}),
      });
      this.ensureCanonicalTask(task);

      const { teamRunId } = await this.createManagedTeamRun(task, agent, version);
      const session = await this.managedSessionRepo.create({
        id: randomUUID(),
        agentId: agent.id,
        agentVersion: version.version,
        environmentId: environment.id,
        title: input.title,
        status: "running",
        surface,
        workspaceId: environment.config.workspaceId,
        backingTaskId: task.id,
        backingTeamRunId: teamRunId,
        resumedFromSessionId: internal.resumedFromSessionId,
        latestSummary: undefined,
        startedAt: now,
      });
      await this.managedSessionEventRepo.create({
        sessionId: session.id,
        timestamp: now,
        type: "session.created",
        payload: {
          agentId: agent.id,
          agentVersion: version.version,
          environmentId: environment.id,
          backingTaskId: task.id,
          backingTeamRunId: teamRunId,
          surface,
          ...sessionTemplatePayload,
        },
      });
      await this.registerWorkContext(session);
      if (input.initialEvent?.type === "user.message") {
        await this.managedSessionEventRepo.create({
          sessionId: session.id,
          timestamp: now,
          type: "user.message",
          payload: { content: input.initialEvent.content },
        });
      }
      try {
        await internal.beforeStart?.(task, session);
        await this.agentDaemon.startTask(task);
      } catch (error: Any) {
        const message = error?.message || "Failed to start managed team session";
        await this.teamRunRepo.update(teamRunId, { status: "failed", error: message });
        this.agentDaemon.failTask(task.id, message, {
          resultSummary: message,
        });
        await this.managedSessionRepo.update(session.id, {
          status: "failed",
          latestSummary: message,
          completedAt: Date.now(),
        });
        await this.managedSessionEventRepo.create({
          sessionId: session.id,
          timestamp: Date.now(),
          type: "session.failed",
          payload: { error: message },
        });
        return (await this.refreshSession(session.id)) || session;
      }
      return (await this.refreshSession(session.id)) || session;
    }

    const task = await this.taskRepo.create({
      title: input.title,
      prompt: effectivePrompt,
      rawPrompt: effectivePrompt,
      userPrompt: userPrompt || effectivePrompt,
      status: "pending",
      source: backingTaskSource,
      workspaceId: environment.config.workspaceId,
      agentConfig: baseAgentConfig,
      ...(successCriteria ? { successCriteria } : {}),
    });
    this.ensureCanonicalTask(task);

    const session = await this.managedSessionRepo.create({
      id: randomUUID(),
      agentId: agent.id,
      agentVersion: version.version,
      environmentId: environment.id,
      title: input.title,
      status: "pending",
      surface,
      workspaceId: environment.config.workspaceId,
      backingTaskId: task.id,
      resumedFromSessionId: internal.resumedFromSessionId,
      latestSummary: undefined,
    });
    await this.managedSessionEventRepo.create({
      sessionId: session.id,
      timestamp: now,
      type: "session.created",
      payload: {
        agentId: agent.id,
        agentVersion: version.version,
        environmentId: environment.id,
        backingTaskId: task.id,
        surface,
        ...sessionTemplatePayload,
      },
    });
    await this.registerWorkContext(session);
    if (input.initialEvent?.type === "user.message") {
      await this.managedSessionEventRepo.create({
        sessionId: session.id,
        timestamp: now,
        type: "user.message",
        payload: { content: input.initialEvent.content },
      });
    }

    try {
      await internal.beforeStart?.(task, session);
    } catch (error) {
      if (internal.handoffCheckout) {
        const message =
          "Checkout import stopped before the task started. Review the destination again.";
        this.agentDaemon.failTask(task.id, message, { resultSummary: message });
        await this.managedSessionRepo.update(session.id, {
          status: "failed",
          latestSummary: message,
          completedAt: Date.now(),
        });
        await this.managedSessionEventRepo.create({
          sessionId: session.id,
          timestamp: Date.now(),
          type: "session.failed",
          payload: { error: message },
        });
      }
      throw error;
    }
    await this.agentDaemon.startTask(task);
    return (await this.refreshSession(session.id)) || session;
  }

  async listSessions(params?: {
    limit?: number;
    offset?: number;
    agentId?: string;
    workspaceId?: string;
    status?: ManagedSession["status"];
    surface?: ManagedSession["surface"];
  }): Promise<ManagedSession[]> {
    const sessions = await this.managedSessionRepo.list(params);
    return Promise.all(
      sessions.map(async (session) => {
        if (session.status === "completed") {
          // A cached completion may come from an older client or a previous turn.
          const task = session.backingTaskId
            ? await this.taskRepo.findById(session.backingTaskId)
            : undefined;
          if (!task) return { ...session, status: "unverified" as const };
          if (classifyRunOutcome(task).successful) return session;
        }
        if (session.status === "failed" || session.status === "cancelled") return session;
        return (await this.refreshSession(session.id)) || session;
      }),
    );
  }

  async getSession(sessionId: string): Promise<ManagedSession | undefined> {
    return this.refreshSession(sessionId);
  }

  async getSessionRequirementEvidenceManifest(
    sessionId: string,
  ): Promise<RequirementEvidenceManifest | undefined> {
    const session = await this.managedSessionRepo.findById(sessionId);
    if (!session?.backingTaskId) return undefined;
    return this.agentDaemon
      .getWorkSessionContractService?.()
      .getRequirementEvidenceManifest(session.backingTaskId);
  }

  async previewHandoffCheckout(taskId: string, paths: string[]) {
    const task = await this.taskRepo.findById(taskId);
    if (!task) throw new Error("Handoff task is unavailable.");
    await this.assertWorkspacePermission(task.workspaceId, "canRunAgents");
    const workspace = await this.workspaceRepo.findById(task.workspaceId);
    if (!workspace) throw new Error("The source workspace is unavailable.");
    return (await inspectHandoffSource(this.agentDaemon, workspace, task, paths)).preview;
  }

  /**
   * Export a versioned, redacted handoff package for a managed session or a plain task: the
   * contract, decisions, pending waits, evidence, a bounded transcript and verified file copies.
   */
  async exportHandoff(
    request: unknown,
    selection?: HandoffCheckoutSelection,
  ): Promise<SessionHandoffExportResult> {
    const parsed = SessionHandoffExportRequestSchema.parse(request);
    const managedSession = parsed.sessionId
      ? await this.managedSessionRepo.findById(parsed.sessionId)
      : undefined;
    if (parsed.sessionId && !managedSession) {
      throw new Error(`Managed session not found: ${parsed.sessionId}`);
    }
    const taskId = managedSession ? managedSession.backingTaskId : parsed.taskId;
    if (!taskId) throw new Error("This managed session has no backing task to export");
    const task = await this.taskRepo.findById(taskId);
    if (!task) throw new Error(`Task not found: ${taskId}`);
    const workspace = await this.workspaceRepo.findById(task.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${task.workspaceId}`);
    await this.assertWorkspacePermission(task.workspaceId, "canRunAgents");
    const contracts = this.agentDaemon.getWorkSessionContractService?.();
    const result = contracts?.getForTask(task.id);
    if (!contracts || !result) {
      throw new Error("The session record for this task is not available");
    }

    const now = Date.now();
    const packageId = `handoff-${now.toString(36)}-${randomUUID().slice(0, 8)}`;
    const packageRoot = resolveHandoffPackageRoot(workspace, parsed.targetDir);
    const warnings: string[] = [];
    // Code selection is restricted to the desktop owner and never silently adds artifact copies.
    const { artifacts, copies } = selection
      ? { artifacts: [], copies: [] }
      : collectHandoffArtifacts(
          workspace,
          latestCommittedRevisions(result.aggregate.artifactRevisions),
          warnings,
        );
    const items = contracts.getProtocolService().getRepository().listAllItems(result.session.id);
    const checkpoint = await this.loadHandoffCheckpoint(workspace, task.id);
    const selected = selection
      ? await inspectHandoffSource(this.agentDaemon, workspace, task, selection.paths)
      : undefined;
    if (selected && selection) {
      const current = await this.taskRepo.findById(task.id);
      if (
        selection.revision !== selected.preview.revision ||
        !current ||
        current.status !== task.status ||
        current.runId !== task.runId ||
        current.worktreeStatus !== task.worktreeStatus ||
        current.worktreeBranch !== task.worktreeBranch ||
        current.worktreePath !== task.worktreePath
      )
        throw new Error("The source changed. Review the selected changes again.");
      warnings.push(
        "Only the selected edits travel with the session. Artifact copies and Git history stay here.",
      );
    }
    const manifest = sealHandoffManifest({
      ...buildHandoffManifestBody({
        packageId,
        exportedAt: now,
        source: {
          ...(managedSession ? { managedSessionId: managedSession.id } : {}),
          workSessionId: result.session.id,
          taskId: task.id,
          workspaceId: task.workspaceId,
          ...(selected ? { branch: selected.checkout.branch } : {}),
          ...(managedSession
            ? {
                agentId: managedSession.agentId,
                agentVersion: managedSession.agentVersion,
                environmentId: managedSession.environmentId,
              }
            : {}),
          status: String(task.terminalStatus || task.status || "unknown").slice(0, 64),
          title: (managedSession?.title || task.title || "Untitled session").slice(0, 500),
        },
        aggregate: result.aggregate,
        items,
        artifacts,
        checkpoint,
        warnings,
      }),
      ...(selected ? { checkout: selected.checkout } : {}),
    });
    const packageDir = writeHandoffPackage(workspace, packageRoot, manifest, copies);
    if (managedSession) {
      await this.managedSessionEventRepo.create({
        sessionId: managedSession.id,
        timestamp: now,
        type: "handoff.exported",
        payload: {
          packageId,
          packageDir: path.relative(workspace.path, packageDir) || packageDir,
          artifactsCopied: copies.length,
          manifestChecksum: manifest.checksum,
          warningCount: manifest.warnings.length,
        },
      });
    }
    return {
      packageId,
      packageDir,
      manifestPath: path.join(packageDir, HANDOFF_MANIFEST_FILE),
      artifactsCopied: copies.length,
      manifestChecksum: manifest.checksum,
      sourceWorkspaceId: workspace.id,
      sourceTaskId: task.id,
      ...(!selected &&
      task.worktreeStatus === "active" &&
      task.worktreeBranch &&
      task.worktreePath &&
      !task.agentConfig?.secondOpinion &&
      ["paused", "completed", "failed", "cancelled"].includes(task.status)
        ? { canSelectCheckout: true }
        : {}),
      ...(selected
        ? {
            checkout: {
              branch: selected.preview.branch,
              head: selected.preview.head,
              base: selected.preview.base,
              files: selected.preview.files,
            },
          }
        : {}),
      files: manifest.artifacts
        .filter((artifact) => artifact.copied)
        .map(({ path, size, sha256 }) => ({ path, size, sha256 })),
      warnings: manifest.warnings,
    };
  }

  /**
   * Continue an exported session as a new managed session. The package is verified, files are
   * restored only when their checksum matches, decisions are seeded into the new contract, and
   * pending approvals become new pending waits: nothing the earlier session asked for is granted.
   */
  private readonly checkoutImports = new Set<string>();

  readonly desktopHandoffs = new DesktopHandoffReceiver({
    destination: async (id) => {
      const environment = await this.managedEnvironmentRepo.findById(id);
      if (environment?.status !== "active" || environment.kind !== "cowork_local")
        throw new Error("Choose an active local environment.");
      const workspace = await this.workspaceRepo.findById(environment.config.workspaceId);
      if (!workspace) throw new Error("This environment's workspace is unavailable.");
      await this.assertWorkspacePermission(workspace.id, "canRunAgents");
      return { workspace, environment };
    },
    agent: (id) => this.managedAgentRepo.findById(id),
    event: (id) => this.managedSessionEventRepo.findById(id),
    receipts: (workspaceId) => this.managedSessionEventRepo.listHandoffReceipts(workspaceId),
    taskReceipt: async (taskId) => {
      const session = await this.managedSessionRepo.findByBackingTaskId(taskId);
      if (!session) return;
      const task = await this.taskRepo.findById(taskId);
      if (task?.workspaceId !== session.workspaceId) return;
      await this.assertWorkspacePermission(session.workspaceId, "canViewAgents");
      // Imports record a receipt immediately after session creation and before execution.
      const events = await this.managedSessionEventRepo.listBySessionId(session.id, 12);
      const event = events.find((entry) => entry.type === "handoff.imported");
      return event && { event, workspaceId: session.workspaceId };
    },
    // This entry point is only reached from the local owner window, never from a host request.
    transfer: (request) => this.runHandoffImport(request, "desktop"),
  });

  async importHandoff(request: unknown, localAdmin = false): Promise<SessionHandoffImportResult> {
    return this.runHandoffImport(request, localAdmin ? "local-admin" : "remote");
  }

  private async runHandoffImport(
    request: unknown,
    origin: "local-admin" | "remote" | "desktop",
  ): Promise<SessionHandoffImportResult> {
    const desktop = origin === "desktop";
    const parsed = SessionHandoffImportRequestSchema.parse(request);
    const environment = await this.managedEnvironmentRepo.findById(parsed.environmentId);
    if (!environment) throw new Error(`Managed environment not found: ${parsed.environmentId}`);
    if (desktop && (environment.status !== "active" || environment.kind !== "cowork_local"))
      throw new Error("Choose an active local environment.");
    const workspace = await this.workspaceRepo.findById(environment.config.workspaceId);
    if (!workspace) throw new Error(`Workspace not found: ${environment.config.workspaceId}`);
    await this.assertWorkspacePermission(workspace.id, "canRunAgents");
    const { manifest, packageDir } = readHandoffPackage(workspace, parsed.manifestPath);
    if (
      manifest.checkout &&
      (origin === "remote" ||
        manifest.artifacts.length ||
        manifest.source.branch !== manifest.checkout.branch)
    )
      throw new Error(
        "A checkout handoff requires the local admin CLI and a separate, reviewed change set.",
      );
    if (parsed.applyCheckout && (!manifest.checkout || parsed.dryRun))
      throw new Error("Only use --apply-checkout when accepting a reviewed checkout handoff.");
    if (
      manifest.checkout &&
      !parsed.dryRun &&
      (!parsed.expectedReviewDigest || !parsed.applyCheckout)
    )
      throw new Error(
        "Preview the changes with --dry-run, then confirm --apply-checkout BRANCH and --expect-review DIGEST.",
      );
    // Everything that can refuse the import is checked before a file is written.
    const agentId = parsed.agentId || manifest.source.agentId;
    if (!agentId) {
      throw new Error("Choose the managed agent to continue with (agentId)");
    }
    const agent = await this.managedAgentRepo.findById(agentId);
    if (!agent) {
      throw new Error(`Managed agent not found: ${agentId}. Choose an agent on this installation.`);
    }
    if (agent.status === "suspended" || agent.status === "archived") {
      throw new Error(`Managed agent is ${agent.status} and cannot be run: ${agent.name}`);
    }
    if (manifest.checkout) {
      const version = await this.managedAgentVersionRepo.find(agent.id, agent.currentVersion);
      if (
        !version ||
        version.executionMode !== "solo" ||
        version.runtimeDefaults?.requireWorktree ||
        environment.config.requireWorktree
      )
        throw new Error(
          "Choose a solo agent and environment without a separate worktree requirement.",
        );
    }
    const sourceSessionId = manifest.source.managedSessionId;
    const sourceSession = sourceSessionId
      ? await this.managedSessionRepo.findById(sourceSessionId)
      : undefined;
    // Lineage only to a session of the same workspace on this installation.
    const resumedFromSessionId =
      sourceSession && sourceSession.workspaceId === workspace.id ? sourceSession.id : undefined;
    // The same rule for what the source session had read: the task the package names is
    // carried from only when it exists here, in this workspace. The id comes from the package.
    const namedSourceTask = manifest.source.taskId
      ? await this.taskRepo.findById(manifest.source.taskId)
      : undefined;
    const localSourceTaskId =
      namedSourceTask && namedSourceTask.workspaceId === workspace.id
        ? namedSourceTask.id
        : undefined;
    const destination = {
      workspaceId: workspace.id,
      environmentId: environment.id,
      environmentRevision: environment.revision,
      agentId: agent.id,
      agentVersion: agent.currentVersion,
    };
    // Stable across restarts, including when someone has manually restored the checkout.
    const eventId =
      manifest.checkout || desktop
        ? handoffReceiptKey(workspace.id, manifest.checksum, !!manifest.checkout)
        : undefined;
    if (eventId && (await this.managedSessionEventRepo.findById(eventId)))
      throw new Error("This checkout handoff was already received in this workspace.");
    const code = manifest.checkout
      ? await inspectHandoffTarget(workspace, manifest.checkout)
      : undefined;
    if (parsed.applyCheckout && code?.review.targetBranch !== parsed.applyCheckout)
      throw new Error(
        "The destination branch does not match the confirmed checkout. Run a new dry run.",
      );
    const plan = restoreHandoffArtifacts(workspace, packageDir, manifest, {
      dryRun: true,
      desktop,
    });
    const preview = reviewHandoff(manifest, destination, plan, code?.review);
    if (parsed.expectedReviewDigest && parsed.expectedReviewDigest !== preview.reviewDigest) {
      throw new Error(
        "The handoff package, destination or files changed. Run a new dry run before importing.",
      );
    }
    if (parsed.dryRun) {
      return {
        packageId: manifest.packageId,
        restoredPaths: plan.restored.map((artifact) => artifact.relativePath),
        skipped: plan.skipped,
        review: preview,
        ...(code ? { checkoutDiff: code.diff, checkoutRoot: code.root } : {}),
        originVerified: false,
        dryRun: true,
      };
    }

    const { restored, skipped } = restoreHandoffArtifacts(workspace, packageDir, manifest, {
      desktop,
    });
    const review = reviewHandoff(manifest, destination, { restored, skipped }, code?.review);
    if (parsed.expectedReviewDigest && review.reviewDigest !== preview.reviewDigest) {
      throw new Error(
        "The file restore changed during import. Some copies may have been written. No session started. Review a new dry run.",
      );
    }
    const restoredPaths = restored.map((artifact) => artifact.relativePath);
    const text = renderHandoffImportMessage(manifest, {
      now: Date.now(),
      restoredPaths,
      skipped,
      userMessage: parsed.message,
    });
    let receipt: SessionHandoffReceipt | undefined;
    if (eventId && this.checkoutImports.has(workspace.id))
      throw new Error("A checkout handoff is already in progress for this workspace.");
    if (eventId) this.checkoutImports.add(workspace.id);
    try {
      const session = await this.createSession(
        {
          agentId,
          environmentId: environment.id,
          title: (parsed.title || `Continue: ${manifest.source.title}`).slice(0, 500),
          initialEvent: { type: "user.message", content: [{ type: "text", text }] },
        },
        {
          resumedFromSessionId,
          handoffDestination: destination,
          handoffCheckout: Boolean(code),
          beforeStart: async (task, created) => {
            let finish: ((received: boolean) => void) | undefined;
            if (manifest.checkout && eventId) {
              const effective = this.agentDaemon.getEffectiveWorkspaceForTask(task.id);
              if (
                !effective ||
                effective.id !== workspace.id ||
                (await this.managedSessionEventRepo.findById(eventId))
              )
                throw new Error("The destination changed or already received this checkout.");
              const current = await inspectHandoffTarget(effective, manifest.checkout);
              if (
                reviewHandoff(manifest, destination, plan, current.review).reviewDigest !==
                  preview.reviewDigest ||
                readHandoffPackage(effective, parsed.manifestPath).manifest.checksum !==
                  manifest.checksum
              )
                throw new Error(
                  "The checkout or the package changed. Review the destination again.",
                );
              finish = current.apply();
            }
            try {
              // The first message quotes the package, a file that may come from anywhere: the
              // new session is always marked with the package itself, before it runs. When the
              // source session is a task of this workspace, it also takes on what that had read.
              this.agentDaemon.recordSensitiveSourceRead(
                task.id,
                handoffPackageSource(manifest.packageId),
              );
              this.agentDaemon.carryUntrustedSources(localSourceTaskId, task.id);
              try {
                this.seedHandoffContract(task, manifest, restored);
              } catch (error) {
                // The first message already carries the package; a seeding failure loses only the
                // durable copy of its ledger, so the session still starts.
                workContextLogger.warn(
                  "Could not seed the handoff into the session contract:",
                  error,
                );
              }
              receipt = {
                sessionId: created.id,
                taskId: task.id,
                recordedAt: Date.now(),
                reviewDigest: review.reviewDigest,
                manifestChecksum: review.manifestChecksum,
                status: skipped.length > 0 ? "partial" : "received",
              };
              const recorded = await this.managedSessionEventRepo.create({
                ...(eventId ? { id: eventId } : {}),
                sessionId: created.id,
                timestamp: receipt.recordedAt,
                type: "handoff.imported",
                payload: {
                  packageId: manifest.packageId,
                  sourceWorkSessionId: manifest.source.workSessionId,
                  ...(sourceSessionId ? { sourceManagedSessionId: sourceSessionId } : {}),
                  originVerified: false,
                  review,
                  receipt,
                  restoredPaths,
                  skipped,
                },
              });
              if (
                eventId &&
                (recorded.sessionId !== created.id ||
                  (await this.managedSessionEventRepo.findById(eventId))?.sessionId !== created.id)
              )
                throw new Error("This checkout handoff already has a destination receipt.");
            } catch (error) {
              finish?.(false);
              throw error;
            }
            finish?.(true);
          },
        },
      );
      return {
        session,
        packageId: manifest.packageId,
        restoredPaths,
        skipped,
        review,
        receipt,
        originVerified: false,
      };
    } finally {
      if (eventId) this.checkoutImports.delete(workspace.id);
    }
  }

  private seedHandoffContract(
    task: Task,
    manifest: SessionHandoffManifest,
    restored: RestoredHandoffArtifact[],
  ): void {
    const contracts = this.agentDaemon.getWorkSessionContractService?.();
    if (!contracts) return;
    const { session } = contracts.ensureForTask(task);
    const repository = contracts.getRepository();
    const importedFrom = {
      packageId: manifest.packageId,
      sourceWorkSessionId: manifest.source.workSessionId,
      sourceTaskId: manifest.source.taskId,
      ...(manifest.source.managedSessionId
        ? { sourceManagedSessionId: manifest.source.managedSessionId }
        : {}),
    };
    const key = (suffix: string) => `handoff:${manifest.packageId}:${suffix}`;
    for (const requirement of manifest.contract?.requirements ?? []) {
      repository.appendConstraint({
        sessionId: session.id,
        kind: "constraint",
        key: `handoff-requirement:${requirement.id}`.slice(0, 500),
        statement: `(imported, unverified) Earlier requirement (${requirement.status}): ${requirement.description}`,
        // Earlier completion is history. The destination must supply its own evidence.
        status: requirement.status === "waived" ? "superseded" : "active",
        owner: "handoff",
        metadata: { importedFrom, sourceRequirementStatus: requirement.status },
        idempotencyKey: key(`requirement:${requirement.id}`),
      });
    }
    for (const entry of manifest.constraints) {
      repository.appendConstraint({
        sessionId: session.id,
        // Requirement corrections point at requirement ids of the old contract; carry them as
        // plain constraints so they cannot reopen requirements of the new one.
        kind: entry.kind === "requirement" ? "constraint" : entry.kind,
        key: `handoff:${entry.key}`.slice(0, 500),
        statement: `(imported, unverified) ${entry.statement}`,
        status: entry.status === "satisfied" ? "active" : entry.status,
        ...(entry.owner ? { owner: entry.owner } : {}),
        metadata: {
          importedFrom: { ...importedFrom, entryId: entry.id },
          sourceStatus: entry.status,
        },
        idempotencyKey: key(`constraint:${entry.id}`),
      });
    }
    for (const wait of manifest.waits) {
      contracts.beginWait(task.id, {
        kind: wait.kind,
        requestId: key(`wait:${wait.id}`),
        reason: `Carried over from the earlier session; ask again: ${wait.reason}`,
        payload: { importedFromHandoff: { ...importedFrom, waitId: wait.id } },
        ...(wait.expiresAt ? { expiresAt: wait.expiresAt } : {}),
        idempotencyKey: key(`wait:${wait.id}`),
      });
    }
    for (const artifact of restored) {
      repository.createArtifactRevision({
        sessionId: session.id,
        taskId: task.id,
        path: artifact.absolutePath,
        mimeType: artifact.mimeType,
        sha256: artifact.sha256,
        size: artifact.size,
        createdBy: "handoff",
        metadata: { importedFrom, alreadyPresent: artifact.alreadyPresent },
        idempotencyKey: key(`artifact:${artifact.relativePath}`),
      });
    }
    const protocol = contracts.getProtocolService().getRepository();
    const turn =
      protocol.getCurrentTurn(session.id) ||
      protocol.createTurn({
        sessionId: session.id,
        taskId: task.id,
        actor: "system",
        idempotencyKey: key("turn"),
      });
    protocol.appendItem({
      sessionId: session.id,
      turnId: turn.id,
      kind: "status",
      actor: "system",
      payload: {
        eventType: "handoff_imported",
        payload: {
          ...importedFrom,
          verification: "rerun-required",
          sourceSatisfiedRequirements: (manifest.contract?.requirements ?? [])
            .filter((requirement) => requirement.status === "satisfied")
            .map((requirement) => requirement.id),
          completedSideEffects: manifest.completedSideEffects,
          pendingWaits: manifest.waits.length,
        },
      },
      idempotencyKey: key("imported"),
    });
  }

  private async loadHandoffCheckpoint(
    workspace: Workspace,
    taskId: string,
  ): Promise<SessionHandoffManifest["checkpoint"]> {
    try {
      const checkpoint = await TranscriptStore.loadCheckpoint(
        workspace.path,
        taskId,
        (candidate) => {
          try {
            assertWorkspaceFilesystemAccess(workspace, candidate, "read", "task checkpoint");
            return true;
          } catch {
            return false;
          }
        },
      );
      if (!checkpoint) return undefined;
      const raw =
        checkpoint.explicitChatSummaryBlock ||
        (checkpoint.structuredSummary ? JSON.stringify(checkpoint.structuredSummary) : "");
      const redacted = redactWorkSessionValue(raw);
      const summary =
        typeof redacted === "string" ? redactSecrets(redacted).text.slice(0, 8_000) : "";
      if (!summary || summary === "[redacted]") return undefined;
      return {
        createdAt: Math.max(0, Math.floor(Number(checkpoint.timestamp) || Date.now())),
        ...(typeof checkpoint.messageCount === "number"
          ? { messageCount: Math.max(0, Math.floor(checkpoint.messageCount)) }
          : {}),
        summary,
      };
    } catch (error) {
      // A checkpoint is optional context; the package is still useful without it.
      workContextLogger.warn("Handoff export could not read the task checkpoint:", error);
      return undefined;
    }
  }

  async listSessionEvents(sessionId: string, limit = 500): Promise<ManagedSessionEvent[]> {
    const session = await this.refreshSession(sessionId);
    if (!session) return [];
    return this.managedSessionEventRepo.listBySessionId(sessionId, limit);
  }

  async cancelSession(sessionId: string): Promise<ManagedSession | undefined> {
    const session = await this.managedSessionRepo.findById(sessionId);
    if (!session) return undefined;
    await this.assertWorkspacePermission(session.workspaceId, "canRunAgents");
    if (session.backingTeamRunId) {
      await this.cancelManagedTeamRun(session.backingTeamRunId);
    }
    if (session.backingTaskId) {
      await this.agentDaemon.cancelTask(session.backingTaskId).catch(() => {});
    }
    await this.managedSessionEventRepo.create({
      sessionId,
      timestamp: Date.now(),
      type: "status.changed",
      payload: { status: "cancelled", reason: "user_cancelled" },
    });
    return this.refreshSession(sessionId);
  }

  async resumeSession(sessionId: string): Promise<{ resumed: boolean; session?: ManagedSession }> {
    const session = await this.managedSessionRepo.findById(sessionId);
    if (!session?.backingTaskId) return { resumed: false, session };
    await this.assertWorkspacePermission(session.workspaceId, "canResumeSessions");
    if (session.backingTeamRunId) {
      await this.tickManagedTeamRun(session.backingTeamRunId);
      const refreshed = await this.refreshSession(sessionId);
      return { resumed: true, session: refreshed };
    }
    const resumed = await this.agentDaemon.resumeTask(session.backingTaskId);
    const refreshed = await this.refreshSession(sessionId);
    return { resumed, session: refreshed };
  }

  async sendUserMessage(
    sessionId: string,
    content: ManagedSessionInputContent[],
    expectedTurnId?: string,
  ): Promise<ManagedSession | undefined> {
    return this.sendEvent(sessionId, { type: "user.message", content, expectedTurnId });
  }

  private ensureCanonicalTask(task: Task): void {
    try {
      this.agentDaemon.getWorkSessionProtocolService?.().ensureForTask(task);
    } catch (error) {
      // Canonical protocol persistence is additive; managed sessions must
      // remain usable if an older database cannot create the new projection.
      workContextLogger.warn("Failed to initialize canonical work session:", error);
    }
  }

  private async registerWorkContext(session: ManagedSession): Promise<void> {
    try {
      await this.options.workContextService?.ensureForManagedSession(session);
    } catch (error) {
      // WorkContext is continuity metadata; a failure must not prevent the
      // underlying managed session from starting.
      workContextLogger.warn("Failed to register managed session WorkContext:", error);
    }
  }

  private async steerManagedTeamSession(
    session: ManagedSession,
    content: ManagedSessionInputContent[],
    expectedTurnId?: string,
  ): Promise<void> {
    const teamRun = session.backingTeamRunId
      ? await this.teamRunRepo.findById(session.backingTeamRunId)
      : undefined;
    if (!teamRun) {
      throw new Error(`Managed team run not found: ${session.backingTeamRunId}`);
    }
    if (
      teamRun.status === "completed" ||
      teamRun.status === "failed" ||
      teamRun.status === "cancelled"
    ) {
      throw new Error("Team session is terminal; fork the session to continue.");
    }

    const teamOrchestrator = this.agentDaemon.getTeamOrchestrator();
    if (!teamOrchestrator?.tickRun) {
      throw new Error("Team orchestrator is not initialized");
    }

    const rootTaskId = session.backingTaskId;
    if (!rootTaskId) {
      throw new Error(`Backing team task not found for session: ${session.id}`);
    }
    const rootTask = await this.taskRepo.findById(rootTaskId);
    if (!rootTask) {
      throw new Error(`Backing team task not found: ${session.backingTaskId}`);
    }
    if (expectedTurnId) {
      // The current turn is projected state; wait for this task's pending projections.
      await this.agentDaemon.flushTimelineProjections?.(rootTask.id);
      const protocol = this.agentDaemon.getWorkSessionProtocolService?.();
      protocol?.assertExpectedTurnForTask(rootTask.id, expectedTurnId);
    }
    const message = (await this.materializeContent(content)).trim();
    if (!message) {
      throw new Error("Team steering message cannot be empty");
    }

    // Team-mode managed sessions are orchestrator-backed rather than executor-backed:
    // the root task is the durable source of context used by future team items and
    // synthesis. Persist the steering in both the root task timeline and its prompt
    // context, then tick the run so pending work observes it immediately.
    await this.taskRepo.update(rootTask.id, {
      prompt: appendTeamSteering(rootTask.prompt, message),
    });
    const steeringEvent = this.taskEventRepo.create({
      taskId: rootTask.id,
      timestamp: Date.now(),
      type: "user_message",
      schemaVersion: 2,
      payload: {
        message,
        source: "managed_session_team_steering",
        managedSessionId: session.id,
        teamRunId: teamRun.id,
      },
    });
    try {
      const protocol = this.agentDaemon.getWorkSessionProtocolService?.();
      protocol?.recordTaskEvent(rootTask.id, steeringEvent);
      const contracts = this.agentDaemon.getWorkSessionContractService?.();
      contracts?.recordTaskEvent(rootTask.id, steeringEvent);
    } catch (error) {
      workContextLogger.warn("Failed to dual-write managed team steering:", error);
    }
    await teamOrchestrator.tickRun(teamRun.id, "managed_session_user_steering");
  }

  async sendEvent(
    sessionId: string,
    event: ManagedSessionSendEvent,
  ): Promise<ManagedSession | undefined> {
    const session = await this.managedSessionRepo.findById(sessionId);
    if (!session?.backingTaskId) return undefined;
    await this.assertWorkspacePermission(
      session.workspaceId,
      event.type === "input.received" ? "canAnswerApprovals" : "canRunAgents",
    );

    if (event.type === "requirement.corrected") {
      const parsed = ManagedSessionRequirementCorrectionEventSchema.safeParse(event);
      if (!parsed.success) throw new Error("Invalid managed session requirement correction event");
      const correction: ManagedSessionRequirementCorrectionEvent = parsed.data;
      const contractService = this.agentDaemon.getWorkSessionContractService?.();
      if (!contractService) {
        throw new Error("Work session contract service is not available");
      }
      const eventId = `requirement-correction:${createHash("sha256")
        .update(`${session.id}:${correction.idempotencyKey}`)
        .digest("hex")}`;
      // The contract lives in the host's work-session store and the event log in the
      // services domain (DB6), so no transaction spans both. Both writes are idempotent
      // under the deterministic event id: correct the contract first, so a rejected
      // correction leaves no event, then append the event. If the append fails after the
      // correction, retrying the same event records it without correcting twice.
      const updated = contractService.recordUserRequirementCorrection(session.backingTaskId!, {
        requirementId: correction.requirementId,
        statement: correction.statement,
        criterion: correction.criterion,
        sourceEventId: eventId,
        idempotencyKey: correction.idempotencyKey,
      });
      if (!updated) throw new Error("No outcome contract is available for this session");
      await this.managedSessionEventRepo.create({
        id: eventId,
        sessionId,
        timestamp: Date.now(),
        type: correction.type,
        payload: {
          requirementId: correction.requirementId,
          statement: correction.statement,
          criterion: correction.criterion,
          idempotencyKey: correction.idempotencyKey,
        },
      });
      return this.refreshSession(sessionId);
    }

    if (event.type === "user.message") {
      if (session.backingTeamRunId) {
        await this.steerManagedTeamSession(session, event.content, event.expectedTurnId);
        await this.managedSessionEventRepo.create({
          sessionId,
          timestamp: Date.now(),
          type: "user.message",
          payload: {
            content: event.content,
            routing: "team_root",
            teamRunId: session.backingTeamRunId,
          },
        });
        return this.refreshSession(sessionId);
      }
      const message = await this.materializeContent(event.content);
      await this.managedSessionEventRepo.create({
        sessionId,
        timestamp: Date.now(),
        type: "user.message",
        payload: { content: event.content },
      });
      if (event.expectedTurnId) {
        await this.agentDaemon.sendMessage(session.backingTaskId, message, undefined, undefined, {
          expectedTurnId: event.expectedTurnId,
        });
      } else {
        await this.agentDaemon.sendMessage(session.backingTaskId, message);
      }
      return this.refreshSession(sessionId);
    }

    await this.managedSessionEventRepo.create({
      sessionId,
      timestamp: Date.now(),
      type: "input.received",
      payload: {
        requestId: event.requestId,
        status: event.status || "submitted",
        answers: event.answers || {},
      },
    });
    await this.agentDaemon.respondToInputRequest({
      requestId: event.requestId,
      status: event.status || "submitted",
      answers: event.answers,
    });
    return this.refreshSession(sessionId);
  }

  async getAgentInsights(agentId: string): Promise<ManagedAgentInsights> {
    const workspaceId = await this.resolveWorkspaceIdForAgent(agentId);
    if (workspaceId) await this.assertWorkspacePermission(workspaceId, "canViewAgents");
    const sessions: ManagedSession[] = [];
    const pageSize = 500;
    for (let offset = 0; ; offset += pageSize) {
      const page = await this.listSessions({ limit: pageSize, offset });
      sessions.push(...page.filter((session) => session.agentId === agentId));
      if (page.length < pageSize) break;
    }
    const completedDurations = sessions
      .filter(
        (session) =>
          session.completedAt && session.startedAt && session.completedAt >= session.startedAt,
      )
      .map((session) => (session.completedAt || 0) - (session.startedAt || 0));
    const totalDuration = completedDurations.reduce((sum, value) => sum + value, 0);
    const toolCounts = new Map<string, number>();
    const recentErrors: ManagedAgentInsights["recentErrors"] = [];
    const userKeys = new Set<string>();
    let approvalTotal = 0;
    let approvalResolved = 0;

    for (const session of sessions) {
      if (
        session.status === "failed" ||
        session.status === "cancelled" ||
        session.status === "verification_failed"
      ) {
        recentErrors.push({
          id: session.id,
          message: session.latestSummary || session.status,
          occurredAt: session.updatedAt,
          sessionId: session.id,
        });
      }
      if (!session.backingTaskId) continue;
      const events = this.taskEventRepo.findByTaskId(session.backingTaskId);
      for (const event of events) {
        const effectiveType = event.legacyType || event.type;
        if (effectiveType === "tool_call") {
          const toolName = String(event.payload?.toolName || event.payload?.tool || "").trim();
          if (toolName) {
            toolCounts.set(toolName, (toolCounts.get(toolName) || 0) + 1);
          }
        }
        for (const userKey of this.extractUserKeysFromPayload(event.payload)) {
          userKeys.add(userKey);
        }
      }
      for (const event of await this.listSessionEvents(session.id, 200)) {
        for (const userKey of this.extractUserKeysFromPayload(event.payload)) {
          userKeys.add(userKey);
        }
      }
      const inputs = await this.inputRequestRepo.list({
        limit: 100,
        offset: 0,
        taskId: session.backingTaskId,
      });
      approvalTotal += inputs.length;
      approvalResolved += inputs.filter((request) => request.status === "submitted").length;
    }

    const triggerBreakdown = new Map<string, number>();
    const deploymentBreakdown = new Map<string, number>();
    for (const row of await this.listRoutineRunsForAgent(agentId)) {
      const triggerType = row.run.triggerType || "manual";
      triggerBreakdown.set(triggerType, (triggerBreakdown.get(triggerType) || 0) + 1);
      deploymentBreakdown.set(row.surface, (deploymentBreakdown.get(row.surface) || 0) + 1);
      if (row.run.errorSummary) {
        recentErrors.push({
          id: row.run.id,
          message: row.run.errorSummary,
          occurredAt: row.run.updatedAt || row.run.createdAt || 0,
          routineRunId: row.run.id,
        });
      }
    }
    if (sessions.length > 0) {
      deploymentBreakdown.set(
        "chatgpt",
        (deploymentBreakdown.get("chatgpt") || 0) + sessions.length,
      );
      triggerBreakdown.set("manual", (triggerBreakdown.get("manual") || 0) + sessions.length);
    }

    return {
      agentId,
      totalRuns: sessions.length,
      uniqueUsers: userKeys.size,
      successCount: sessions.filter((session) => session.status === "completed").length,
      failureCount: sessions.filter(
        (session) => session.status === "failed" || session.status === "verification_failed",
      ).length,
      cancelledCount: sessions.filter((session) => session.status === "cancelled").length,
      averageCompletionTimeMs:
        completedDurations.length > 0 ? Math.round(totalDuration / completedDurations.length) : 0,
      approvalRate: approvalTotal > 0 ? Math.round((approvalResolved / approvalTotal) * 100) : 0,
      topTools: Array.from(toolCounts.entries())
        .map(([toolName, count]) => ({ toolName, count }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 5),
      triggerBreakdown: Array.from(triggerBreakdown.entries()).map(([key, count]) => ({
        key,
        count,
      })),
      deploymentSurfaceBreakdown: Array.from(deploymentBreakdown.entries()).map(([key, count]) => ({
        key,
        count,
      })),
      recentErrors: recentErrors
        .sort((left, right) => right.occurredAt - left.occurredAt)
        .slice(0, 5),
      updatedAt: Date.now(),
    };
  }

  async getSlackDeploymentHealth(
    agentId: string,
  ): Promise<import("../../shared/types").ManagedAgentSlackDeploymentHealth> {
    const detail = await this.getAgent(agentId);
    if (!detail?.agent || !detail.currentVersion) {
      throw new Error(`Managed agent not found: ${agentId}`);
    }
    const studio = getStudioConfig(detail.currentVersion);
    const targets = (studio?.channelTargets || []).filter(
      (target) => target.channelType === "slack",
    );
    const healthTargets = targets.map((target) => {
      const channel = this.channelRepo.findById(target.channelId);
      const status = channel?.status || "disconnected";
      return {
        channelId: target.channelId,
        channelName: target.channelName || channel?.name || target.channelId,
        status,
        connected: status === "connected" && !channel?.configReadError,
        misconfigured: Boolean(channel?.configReadError) || status !== "connected",
        securityMode: target.securityMode,
        progressRelayMode: target.progressRelayMode,
        configReadError: channel?.configReadError,
      };
    });
    const slackRuns = (await this.listRoutineRunsForAgent(agentId))
      .filter((row) => row.surface === "slack")
      .map((row) => row.run);
    let lastSuccessful: (typeof slackRuns)[number] | undefined;
    for (const run of slackRuns) {
      if (run.status !== "completed" || run.outputStatus === "failed") continue;
      if (run.backingTaskId) {
        const task = await this.taskRepo.findById(run.backingTaskId);
        if (!task || !classifyRunOutcome(task).successful) continue;
      }
      lastSuccessful = run;
      break;
    }
    const failedRun = slackRuns.find(
      (run) => run.status === "failed" || run.outputStatus === "failed",
    );
    return {
      agentId,
      connectedCount: healthTargets.filter((target) => target.connected).length,
      misconfiguredCount: healthTargets.filter((target) => target.misconfigured).length,
      targets: healthTargets,
      lastSuccessfulRoutedRunAt: lastSuccessful?.updatedAt || lastSuccessful?.finishedAt,
      lastSuccessfulRoutedRunId: lastSuccessful?.id,
      lastDeploymentError:
        healthTargets.find((target) => target.configReadError)?.configReadError ||
        failedRun?.errorSummary,
      updatedAt: Date.now(),
    };
  }

  async getSessionWorkpaper(sessionId: string): Promise<ManagedSessionWorkpaper> {
    const session = await this.getSession(sessionId);
    if (!session) {
      throw new Error(`Managed session not found: ${sessionId}`);
    }
    await this.assertWorkspacePermission(session.workspaceId, "canViewAgents");
    const taskId = session.backingTaskId;
    const workspace = await this.workspaceRepo.findById(session.workspaceId);
    const events = await this.listSessionEvents(sessionId, 200);
    const inputRequests = taskId
      ? await this.inputRequestRepo.list({ limit: 100, offset: 0, taskId })
      : [];
    const artifacts = taskId ? await this.artifactRepo.findByTaskId(taskId) : [];
    const summary =
      session.latestSummary ||
      events
        .map((event) => String(event.payload?.message || event.payload?.content || "").trim())
        .filter(Boolean)
        .slice(-1)[0] ||
      "No summary recorded yet.";
    const canAudit = (await this.getMyWorkspacePermissions(session.workspaceId)).canAuditAgents;

    return {
      sessionId,
      agentId: session.agentId,
      summary,
      evidenceRefs: artifacts.slice(0, 5).map((artifact) => ({
        evidenceId: artifact.id,
        sourceType: "file",
        sourceUrlOrPath: artifact.path,
        capturedAt: artifact.createdAt,
      })),
      decisions: events
        .filter((event) => event.type === "assistant.message")
        .map((event) => ({
          summary: String(event.payload?.message || event.payload?.content || "").trim(),
          timestamp: event.timestamp,
          sourceEventId: event.id,
        }))
        .filter((entry) => entry.summary)
        .slice(-5),
      approvals: inputRequests.map((request) => ({
        requestId: request.id,
        status: request.status,
        summary: request.questions.map((question) => question.question).join(" "),
        createdAt: request.requestedAt,
        resolvedAt: request.resolvedAt,
      })),
      artifacts: artifacts.map((artifact) => ({
        artifactId: artifact.id,
        label: path.basename(artifact.path),
        path: artifact.path,
        mimeType: artifact.mimeType,
        playbackUrl:
          workspace && artifact.mimeType?.startsWith("audio/")
            ? createMediaPlaybackUrl({
                resolvedPath: artifact.path,
                workspaceRoot: workspace.path,
                mimeType: artifact.mimeType,
              })
            : undefined,
      })),
      auditTrail: canAudit
        ? (await this.listAuditEntries(session.agentId, 8)).map((entry) => ({
            id: entry.id,
            action: entry.action,
            summary: entry.summary,
            createdAt: entry.createdAt,
            actorId: entry.actorId,
          }))
        : [],
      generatedAt: Date.now(),
    };
  }

  async convertAgentRoleToManagedAgent(request: ConvertAgentRoleToManagedAgentRequest): Promise<
    Omit<ManagedAgentConversionResult, "routines"> & {
      routineDrafts: CreateManagedAgentRoutineRequest[];
    }
  > {
    const role = await this.agentRoleRepo.findById(request.agentRoleId);
    if (!role) {
      throw new Error(`Agent role not found: ${request.agentRoleId}`);
    }
    const workspace = request.workspaceId
      ? await this.workspaceRepo.findById(request.workspaceId)
      : (await this.workspaceRepo.findAll())[0];
    if (!workspace) {
      throw new Error("At least one workspace is required before converting agent personas");
    }
    const parsedSoul = safeJsonParse<Record<string, unknown>>(role.soul || undefined, {});
    const capabilityFamilies: ManagedAgentToolFamily[] = [];
    if (role.capabilities.includes("research")) capabilityFamilies.push("search", "communication");
    if (role.capabilities.includes("code")) capabilityFamilies.push("files");
    if (role.capabilities.includes("document")) capabilityFamilies.push("documents");
    const environment = await this.createEnvironment({
      name: `${role.displayName} Environment`,
      config: {
        workspaceId: workspace.id,
        accessProfileId: getDefaultManagedAccessProfileId(),
        enableBrowser: true,
        enableComputerUse: false,
        allowedToolFamilies: Array.from(new Set(capabilityFamilies)),
      },
    });
    const metadata: Record<string, unknown> = {
      studio: {
        workflowBrief: role.description || role.displayName,
        instructions: {
          operatingNotes:
            typeof parsedSoul.operatorMandate === "string" ? parsedSoul.operatorMandate : undefined,
        },
        apps: {
          allowedToolFamilies: Array.from(new Set(capabilityFamilies)),
        },
        approvalPolicy: {
          autoApproveReadOnly: true,
          requireApprovalFor: [],
        },
        sharing: {
          visibility: "team",
          ownerLabel: "Converted from Agent Persona",
        },
        deployment: {
          surfaces: ["chatgpt"],
        },
        legacyMirror: {
          agentRoleId: role.id,
        },
        defaultEnvironmentId: environment.id,
        conversion: {
          sourceType: "agent_role",
          sourceId: role.id,
          sourceLabel: role.displayName,
          migratedAt: Date.now(),
        },
      } satisfies ManagedAgentStudioConfig,
    };
    const created = await this.createAgent({
      name: role.displayName,
      description: role.description,
      systemPrompt: role.systemPrompt || `Act as ${role.displayName}.`,
      executionMode: "solo",
      model:
        role.providerType || role.modelKey
          ? {
              providerType: role.providerType,
              modelKey: role.modelKey,
            }
          : undefined,
      metadata,
    });
    await this.agentRoleRepo.update({
      id: role.id,
      soul: JSON.stringify({
        ...parsedSoul,
        managedAgentMigrated: true,
        managedAgentId: created.agent.id,
      }),
    });
    await this.appendAudit({
      agentId: created.agent.id,
      workspaceId: workspace.id,
      action: "converted_from_agent_role",
      summary: `Converted agent persona ${role.displayName}`,
      metadata: { sourceId: role.id },
    });
    return {
      agent: created.agent,
      version: created.version,
      environment,
      sourceType: "agent_role",
      sourceId: role.id,
      routineDrafts: [],
    };
  }

  async convertAutomationProfileToManagedAgent(
    request: ConvertAutomationProfileToManagedAgentRequest,
  ): Promise<
    Omit<ManagedAgentConversionResult, "routines"> & {
      routineDrafts: CreateManagedAgentRoutineRequest[];
    }
  > {
    const profile = await this.automationProfileRepo.findById(request.automationProfileId);
    if (!profile) {
      throw new Error(`Automation profile not found: ${request.automationProfileId}`);
    }
    const role = await this.agentRoleRepo.findById(profile.agentRoleId);
    if (!role) {
      throw new Error(`Agent role not found for automation profile: ${profile.agentRoleId}`);
    }
    const converted = await this.convertAgentRoleToManagedAgent({
      agentRoleId: role.id,
      workspaceId: request.workspaceId,
    });
    const routineDrafts: CreateManagedAgentRoutineRequest[] = profile.enabled
      ? [
          {
            agentId: converted.agent.id,
            name: `${role.displayName} routine`,
            description: "Converted from Automation Profile",
            enabled: true,
            trigger: {
              type: "schedule",
              enabled: true,
              cadenceMinutes: Math.max(15, profile.cadenceMinutes || 60),
            },
          },
        ]
      : [];
    await this.automationProfileRepo.update({
      id: profile.id,
      enabled: false,
      cadenceMinutes: profile.cadenceMinutes,
      profile: profile.profile,
      activeHours: profile.activeHours ?? null,
    });
    await this.updateCurrentStudioConfig(converted.agent.id, (studio) => ({
      ...studio,
      conversion: {
        sourceType: "automation_profile",
        sourceId: profile.id,
        sourceLabel: role.displayName,
        migratedAt: Date.now(),
      },
    }));
    await this.appendAudit({
      agentId: converted.agent.id,
      workspaceId: converted.environment.config.workspaceId,
      action: "converted_from_automation_profile",
      summary: `Converted automation profile for ${role.displayName}`,
      metadata: { sourceId: profile.id },
    });
    return {
      ...converted,
      sourceType: "automation_profile",
      sourceId: profile.id,
      routineDrafts,
    };
  }

  async bridgeTaskEventNotification(
    taskId: string,
    taskEvent: {
      eventId?: string;
      timestamp?: number;
      type: string;
      payload?: unknown;
      status?: string;
    },
  ): Promise<{ session?: ManagedSession; appended?: ManagedSessionEvent }> {
    const session = await this.managedSessionRepo.findByBackingTaskId(taskId);
    if (!session) return {};
    if (
      taskEvent.eventId &&
      (await this.managedSessionEventRepo.hasSourceTaskEvent(session.id, taskEvent.eventId))
    ) {
      return { session: (await this.refreshSession(session.id)) || session };
    }
    if (isRecord(taskEvent.payload) && taskEvent.payload.runRevision !== undefined) {
      const current = await this.taskRepo.findById(taskId);
      if (!current || !matchesRunEvent(current, taskEvent.payload))
        return { session: (await this.refreshSession(session.id)) || session };
    }
    const appended = await this.managedSessionEventRepo.create({
      sessionId: session.id,
      timestamp: taskEvent.timestamp || Date.now(),
      type: mapTaskEventType(taskEvent.type),
      payload: normalizeManagedSessionEventPayload(taskEvent.payload),
      sourceTaskId: taskId,
      sourceTaskEventId: taskEvent.eventId,
    });
    return {
      session: (await this.refreshSession(session.id)) || session,
      appended,
    };
  }

  async refreshSession(sessionId: string): Promise<ManagedSession | undefined> {
    const session = await this.managedSessionRepo.findById(sessionId);
    if (!session) return undefined;
    if (session.backingTaskId) {
      await this.syncTaskEvents(session);
    }
    let nextSession = (await this.managedSessionRepo.findById(sessionId)) || session;
    if (nextSession.backingTaskId && !nextSession.backingTeamRunId) {
      const run = await this.teamRunRepo.findByRootTaskId(nextSession.backingTaskId);
      if (run) {
        nextSession =
          (await this.managedSessionRepo.update(nextSession.id, { backingTeamRunId: run.id })) ||
          nextSession;
      }
    }

    const task = nextSession.backingTaskId
      ? await this.taskRepo.findById(nextSession.backingTaskId)
      : undefined;
    const pendingInputs = nextSession.backingTaskId
      ? await this.inputRequestRepo.findPendingByTaskId(nextSession.backingTaskId)
      : [];
    const nextStatus = toManagedSessionStatus(task, pendingInputs.length > 0);
    const latestSummary =
      task?.resultSummary ||
      (nextSession.backingTeamRunId
        ? (await this.teamRunRepo.findById(nextSession.backingTeamRunId))?.summary
        : undefined) ||
      nextSession.latestSummary;
    const completedAt =
      task?.completedAt ||
      (nextSession.backingTeamRunId
        ? (await this.teamRunRepo.findById(nextSession.backingTeamRunId))?.completedAt
        : undefined) ||
      nextSession.completedAt;

    const updates: Partial<ManagedSession> = {};
    if (nextSession.status !== nextStatus) {
      updates.status = nextStatus;
    }
    if (latestSummary && latestSummary !== nextSession.latestSummary) {
      updates.latestSummary = latestSummary;
    }
    if (!nextSession.startedAt && task?.createdAt) {
      updates.startedAt = task.createdAt;
    }
    if (completedAt && completedAt !== nextSession.completedAt) {
      updates.completedAt = completedAt;
    }
    if (Object.keys(updates).length > 0) {
      nextSession = (await this.managedSessionRepo.update(nextSession.id, updates)) || nextSession;
      if (updates.status) {
        await this.managedSessionEventRepo.create({
          sessionId: nextSession.id,
          timestamp: Date.now(),
          type:
            updates.status === "completed"
              ? "session.completed"
              : updates.status === "failed" || updates.status === "verification_failed"
                ? "session.failed"
                : "status.changed",
          payload: {
            status: updates.status,
            ...(task ? taskRunSummaryFields(task) : {}),
            latestSummary: updates.latestSummary || latestSummary,
          },
        });
      }
    }
    return nextSession;
  }

  private async syncTaskEvents(session: ManagedSession): Promise<void> {
    if (!session.backingTaskId) return;
    const events = this.taskEventRepo.findByTaskId(session.backingTaskId);
    for (const event of events) {
      if (await this.managedSessionEventRepo.hasSourceTaskEvent(session.id, event.id)) continue;
      await this.managedSessionEventRepo.create({
        sessionId: session.id,
        timestamp: event.timestamp,
        type: mapTaskEventType(event.legacyType || event.type),
        payload: normalizeManagedSessionEventPayload(event.payload),
        sourceTaskId: session.backingTaskId,
        sourceTaskEventId: event.id,
      });
    }
  }

  private composeRootPrompt(
    version: ManagedAgentVersion,
    userPrompt: string,
    missingConnections: AgentBuilderConnectionRequirement[] = [],
  ): string {
    const promptParts = [version.systemPrompt.trim()];
    const studio = getStudioConfig(version);
    if (studio?.instructions?.operatingNotes?.trim()) {
      promptParts.push("", "Operating notes:", studio.instructions.operatingNotes.trim());
    }
    const fileRefs = listManagedFileRefs(studio?.fileRefs, undefined);
    if (fileRefs.length > 0) {
      promptParts.push("", "Reference files:", ...fileRefs.map((filePath) => `- ${filePath}`));
    }
    if (studio?.memoryConfig?.mode === "disabled") {
      promptParts.push(
        "",
        "Memory policy:",
        "Avoid relying on long-term memory tools unless the user re-enables them.",
      );
    } else if (studio?.memoryConfig?.sources?.length) {
      promptParts.push(
        "",
        "Preferred memory sources:",
        ...studio.memoryConfig.sources.map((source) => `- ${source}`),
      );
    }
    const allMissingConnections = [...(studio?.missingConnections || []), ...missingConnections];
    if (allMissingConnections.length > 0) {
      promptParts.push(
        "",
        "Unavailable integrations:",
        ...allMissingConnections.map((connection) => `- ${connection.label}: ${connection.reason}`),
        "Continue with available context and clearly state when one of these unavailable integrations blocks a requested step.",
      );
    }
    if (userPrompt.trim()) {
      promptParts.push("", "User request:", userPrompt.trim());
    }
    return promptParts.join("\n");
  }

  private async materializeContent(content: ManagedSessionInputContent[]): Promise<string> {
    const lines: string[] = [];
    for (const item of content) {
      if (item.type === "text" && item.text.trim()) {
        lines.push(item.text.trim());
        continue;
      }
      if (item.type === "file") {
        const artifact = await this.artifactRepo.findById(item.artifactId);
        lines.push(
          artifact?.path
            ? `[Attached artifact: ${artifact.path}]`
            : `[Attached artifact: ${item.artifactId}]`,
        );
      }
    }
    return lines.join("\n\n").trim();
  }

  private buildAgentConfig(
    environment: ManagedEnvironment,
    version: ManagedAgentVersion,
  ): AgentConfig {
    const runtimeDefaults = version.runtimeDefaults || {};
    const studio = getStudioConfig(version);
    const accessProfileId = normalizeManagedAccessProfileId(environment.config.accessProfileId);
    const legacyShellConfig = isLegacyManagedShellConfig(environment.config);
    const agentConfig: AgentConfig = {
      ...(version.model?.providerType ? { providerType: version.model.providerType } : {}),
      ...(version.model?.modelKey ? { modelKey: version.model.modelKey } : {}),
      ...(version.model?.llmProfile ? { llmProfile: version.model.llmProfile } : {}),
      ...(runtimeDefaults.autonomousMode !== undefined
        ? { autonomousMode: runtimeDefaults.autonomousMode }
        : {}),
      ...(runtimeDefaults.requireWorktree || environment.config.requireWorktree
        ? { requireWorktree: true }
        : {}),
      ...(runtimeDefaults.allowUserInput !== undefined
        ? { allowUserInput: runtimeDefaults.allowUserInput }
        : {}),
      ...(accessProfileId
        ? { accessProfileId }
        : !legacyShellConfig
          ? { accessProfileId: getDefaultManagedAccessProfileId() }
          : environment.config.enableShell
            ? { shellAccess: true }
            : {}),
      ...(typeof runtimeDefaults.maxTurns === "number"
        ? { maxTurns: runtimeDefaults.maxTurns }
        : {}),
      ...(runtimeDefaults.webSearchMode
        ? { webSearchMode: runtimeDefaults.webSearchMode as Any }
        : {}),
      ...(runtimeDefaults.toolRestrictions?.length
        ? { toolRestrictions: [...runtimeDefaults.toolRestrictions] }
        : {}),
    };

    const memoryRestrictions = toMemoryToolRestrictions(studio?.memoryConfig)?.deniedTools || [];
    if (memoryRestrictions.length > 0) {
      agentConfig.toolRestrictions = Array.from(
        new Set([...(agentConfig.toolRestrictions || []), ...memoryRestrictions]),
      );
    }

    const managedApprovalTypes = toManagedApprovalTypes(studio?.approvalPolicy);
    if (managedApprovalTypes.length > 0) {
      agentConfig.autoApproveTypes = Array.from(
        new Set([...(agentConfig.autoApproveTypes || []), ...managedApprovalTypes]),
      );
    }
    if (studio?.approvalPolicy) {
      agentConfig.allowUserInput = true;
      agentConfig.pauseForRequiredDecision = true;
    }

    const allowedTools = new Set<string>(runtimeDefaults.allowedTools || []);
    const mcpToolAccess = this.resolveMcpToolAccess(environment);
    for (const tool of mcpToolAccess.allowedTools) allowedTools.add(tool);
    if (allowedTools.size > 0 || mcpToolAccess.hasMcpServerAllowlist) {
      agentConfig.allowedTools = Array.from(allowedTools);
    }
    if (version.executionMode === "team") {
      const template = version.teamTemplate || {};
      if (template.collaborativeMode) agentConfig.collaborativeMode = true;
    }

    return agentConfig;
  }

  private resolveMcpToolAccess(environment: ManagedEnvironment): ManagedMcpToolAccessResolution {
    return resolveManagedMcpToolAccess(environment.config);
  }

  private validateManagedAccountRefs(managedAccountRefs?: string[]): void {
    for (const accountId of managedAccountRefs || []) {
      if (!ManagedAccountManager.getById(accountId)) {
        throw new Error(`Managed account not found: ${accountId}`);
      }
    }
  }

  private async createManagedTeamRun(
    rootTask: Task,
    agent: ManagedAgent,
    version: ManagedAgentVersion,
  ): Promise<{ teamId: string; teamRunId: string }> {
    const activeRoles = (await this.agentRoleRepo.findAll(false)).filter((role) => role.isActive);
    const template = version.teamTemplate || {};
    const leadAgentRoleId =
      (template.leadAgentRoleId &&
        (await this.agentRoleRepo.findById(template.leadAgentRoleId))?.id) ||
      activeRoles[0]?.id;
    if (!leadAgentRoleId) {
      throw new Error("No active agent role available for managed team session");
    }

    const team = await this.teamRepo.create({
      workspaceId: rootTask.workspaceId,
      name: `ManagedAgent-${agent.name}-${Date.now()}`,
      description: `Managed team for agent ${agent.name}`,
      leadAgentRoleId,
      maxParallelAgents: Math.max(
        1,
        template.maxParallelAgents || template.memberAgentRoleIds?.length || 1,
      ),
      persistent: false,
    });
    for (const [index, roleId] of (template.memberAgentRoleIds || []).entries()) {
      if (!(await this.agentRoleRepo.findById(roleId))) continue;
      await this.teamMemberRepo.add({
        teamId: team.id,
        agentRoleId: roleId,
        memberOrder: (index + 1) * 10,
        isRequired: true,
      });
    }
    const run = await this.teamRunRepo.create({
      teamId: team.id,
      rootTaskId: rootTask.id,
      status: "running",
      collaborativeMode: template.collaborativeMode ?? true,
    });

    const memberRoleIds = template.memberAgentRoleIds?.length
      ? template.memberAgentRoleIds
      : [leadAgentRoleId];
    for (const [index, roleId] of memberRoleIds.entries()) {
      if (!(await this.agentRoleRepo.findById(roleId))) continue;
      await this.teamItemRepo.create({
        teamRunId: run.id,
        title: (await this.agentRoleRepo.findById(roleId))?.displayName || `Agent ${index + 1}`,
        description: rootTask.prompt,
        ownerAgentRoleId: roleId,
        status: "todo",
        sortOrder: (index + 1) * 10,
      });
    }
    return { teamId: team.id, teamRunId: run.id };
  }

  private async tickManagedTeamRun(teamRunId: string): Promise<void> {
    const teamOrchestrator = this.agentDaemon.getTeamOrchestrator();
    if (teamOrchestrator?.tickRun) {
      await teamOrchestrator.tickRun(teamRunId, "managed_session_create");
    }
  }

  private async cancelManagedTeamRun(teamRunId: string): Promise<void> {
    const teamOrchestrator = this.agentDaemon.getTeamOrchestrator();
    if (teamOrchestrator?.cancelRun) {
      await teamOrchestrator.cancelRun(teamRunId);
    }
  }

  private async syncLegacyMirror(
    agent: ManagedAgent,
    version: ManagedAgentVersion,
    previousStudio?: ManagedAgentStudioConfig,
  ): Promise<ManagedAgentVersion> {
    const studio = getStudioConfig(version);
    if (!studio) return version;

    const templateId = studio.templateId;
    const roleId = studio.legacyMirror?.agentRoleId ?? previousStudio?.legacyMirror?.agentRoleId;
    const existingRole =
      (roleId ? await this.agentRoleRepo.findById(roleId) : undefined) ||
      (await this.agentRoleRepo.findAll(true)).find((role) =>
        roleMirrorsManagedAgent(role, agent.id),
      ) ||
      (await (async () => {
        const namedRole = await this.agentRoleRepo.findByName(
          managedMirrorRoleBaseName(agent.name),
        );
        return roleMirrorsManagedAgent(namedRole, agent.id) ? namedRole : undefined;
      })());
    const heartbeatPolicy = studio.scheduleConfig?.enabled
      ? {
          enabled: true,
          cadenceMinutes: Math.max(15, studio.scheduleConfig.cadenceMinutes || 180),
          activeHours: studio.scheduleConfig.activeHours ?? null,
          profile: "operator" as const,
        }
      : undefined;
    const sourceTemplateVersion =
      typeof version.version === "number" ? String(version.version) : undefined;
    const autonomyPolicy = toManagedAutonomyPolicy(studio.approvalPolicy);
    let mirroredRole = existingRole;
    if (existingRole) {
      mirroredRole = await this.agentRoleRepo.update({
        id: existingRole.id,
        displayName: agent.name,
        description: agent.description,
        sourceTemplateId: templateId ?? null,
        sourceTemplateVersion: sourceTemplateVersion ?? null,
        systemPrompt: version.systemPrompt,
        providerType: version.model?.providerType,
        modelKey: version.model?.modelKey,
        capabilities: deriveCapabilities(templateId),
        toolRestrictions: toMemoryToolRestrictions(studio.memoryConfig),
        autonomyLevel: studio.scheduleConfig?.enabled ? "lead" : "specialist",
        soul: JSON.stringify({
          managedAgentId: agent.id,
          managedAgentVersion: version.version,
          studio,
          autonomyPolicy,
          sourceTemplateId: templateId,
          sourceTemplateVersion,
        }),
      });
    } else {
      mirroredRole = await this.createLegacyMirrorRole(agent, {
        name: managedMirrorRoleBaseName(agent.name),
        displayName: agent.name,
        description: agent.description,
        roleKind: "custom",
        sourceTemplateId: templateId,
        sourceTemplateVersion,
        systemPrompt: version.systemPrompt,
        providerType: version.model?.providerType,
        modelKey: version.model?.modelKey,
        capabilities: deriveCapabilities(templateId),
        toolRestrictions: toMemoryToolRestrictions(studio.memoryConfig),
        autonomyLevel: studio.scheduleConfig?.enabled ? "lead" : "specialist",
        soul: JSON.stringify({
          managedAgentId: agent.id,
          managedAgentVersion: version.version,
          studio,
          autonomyPolicy,
          sourceTemplateId: templateId,
          sourceTemplateVersion,
        }),
        heartbeatPolicy,
      });
    }

    let automationProfileId = studio.legacyMirror?.automationProfileId;
    if (mirroredRole) {
      if (studio.scheduleConfig?.enabled) {
        const profile = await this.automationProfileRepo.createOrReplace({
          agentRoleId: mirroredRole.id,
          enabled: false,
          cadenceMinutes: Math.max(15, studio.scheduleConfig.cadenceMinutes || 180),
          profile: "operator",
          activeHours: studio.scheduleConfig.activeHours ?? null,
        });
        automationProfileId = profile.id;
      } else {
        const existingProfile = await this.automationProfileRepo.findByAgentRoleId(mirroredRole.id);
        if (existingProfile) {
          await this.automationProfileRepo.update({
            id: existingProfile.id,
            enabled: false,
            cadenceMinutes: existingProfile.cadenceMinutes,
            profile: existingProfile.profile,
            activeHours: existingProfile.activeHours ?? null,
          });
          automationProfileId = existingProfile.id;
        }
      }
      this.syncSlackTargets(
        mirroredRole.id,
        previousStudio?.channelTargets,
        agent.status === "active" ? studio.channelTargets : [],
      );
    }

    const nextStudio: ManagedAgentStudioConfig = {
      ...studio,
      legacyMirror: {
        ...studio.legacyMirror,
        ...(mirroredRole ? { agentRoleId: mirroredRole.id } : {}),
        ...(automationProfileId ? { automationProfileId } : {}),
      },
    };
    return (
      (await this.managedAgentVersionRepo.updateMetadata(
        version.agentId,
        version.version,
        setStudioConfigMetadata(version.metadata, nextStudio),
      )) || version
    );
  }

  private async createLegacyMirrorRole(
    agent: ManagedAgent,
    request: CreateAgentRoleRequest,
  ): Promise<AgentRole> {
    const reservedNames = new Set<string>();
    let lastConstraintError: unknown;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const name = await this.allocateManagedMirrorRoleName(agent, reservedNames);
      try {
        return await this.agentRoleRepo.create({
          ...request,
          name,
        });
      } catch (error) {
        if (!isAgentRoleNameUniqueConstraint(error)) {
          throw error;
        }
        const existingRole = await this.agentRoleRepo.findByName(name);
        if (existingRole && roleMirrorsManagedAgent(existingRole, agent.id)) {
          return existingRole;
        }
        reservedNames.add(name);
        lastConstraintError = error;
      }
    }

    const detail = lastConstraintError instanceof Error ? `: ${lastConstraintError.message}` : "";
    throw new Error(
      `Unable to allocate legacy mirror role name for managed agent: ${agent.name}${detail}`,
    );
  }

  private async allocateManagedMirrorRoleName(
    agent: ManagedAgent,
    reservedNames: Set<string> = new Set(),
  ): Promise<string> {
    const baseName = managedMirrorRoleBaseName(agent.name);
    const existingBase = await this.agentRoleRepo.findByName(baseName);
    if (
      !reservedNames.has(baseName) &&
      (!existingBase || roleMirrorsManagedAgent(existingBase, agent.id))
    ) {
      return baseName;
    }

    const suffix = agent.id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "mirror";
    const candidate = `${baseName}-${suffix}`;
    const existingCandidate = await this.agentRoleRepo.findByName(candidate);
    if (
      !reservedNames.has(candidate) &&
      (!existingCandidate || roleMirrorsManagedAgent(existingCandidate, agent.id))
    ) {
      return candidate;
    }

    for (let index = 2; index < 1000; index += 1) {
      const indexedCandidate = `${candidate}-${index}`;
      const existing = await this.agentRoleRepo.findByName(indexedCandidate);
      if (
        !reservedNames.has(indexedCandidate) &&
        (!existing || roleMirrorsManagedAgent(existing, agent.id))
      ) {
        return indexedCandidate;
      }
    }
    throw new Error(`Unable to allocate legacy mirror role name for managed agent: ${agent.name}`);
  }

  private syncSlackTargets(
    mirroredRoleId: string,
    previousTargets?: ManagedAgentChannelTarget[],
    nextTargets?: ManagedAgentChannelTarget[],
  ): void {
    const relevantChannelIds = new Set<string>();
    for (const target of previousTargets || []) {
      if (target.channelType === "slack") relevantChannelIds.add(target.channelId);
    }
    for (const target of nextTargets || []) {
      if (target.channelType === "slack") relevantChannelIds.add(target.channelId);
    }

    for (const channelId of relevantChannelIds) {
      const channel = this.channelRepo.findById(channelId);
      if (!channel || channel.configReadError) continue;
      const nextTarget = (nextTargets || []).find(
        (target) => target.channelType === "slack" && target.channelId === channelId,
      );
      const currentConfig = { ...channel.config };
      const nextAllowed = Array.isArray(currentConfig.allowedAgentRoleIds)
        ? [...(currentConfig.allowedAgentRoleIds as string[])]
        : [];
      const nextSecurityConfig = { ...(channel.securityConfig || { mode: "pairing" as const }) };

      if (nextTarget && nextTarget.enabled !== false) {
        currentConfig.defaultAgentRoleId = mirroredRoleId;
        if (!nextAllowed.includes(mirroredRoleId)) nextAllowed.push(mirroredRoleId);
        currentConfig.allowedAgentRoleIds = nextAllowed;
        if (nextTarget.progressRelayMode) {
          currentConfig.progressRelayMode = nextTarget.progressRelayMode;
        }
        if (nextTarget.securityMode) {
          nextSecurityConfig.mode = nextTarget.securityMode;
        }
      } else {
        if (currentConfig.defaultAgentRoleId === mirroredRoleId) {
          delete currentConfig.defaultAgentRoleId;
        }
        currentConfig.allowedAgentRoleIds = nextAllowed.filter((id) => id !== mirroredRoleId);
      }

      this.channelRepo.update(channelId, {
        config: currentConfig,
        securityConfig: nextSecurityConfig,
      });
    }
  }

  private async listRoutineRunsForAgent(agentId: string): Promise<
    Array<{
      run: import("../routines/types").RoutineRun;
      definition: Routine;
      surface: "slack" | "chatgpt";
    }>
  > {
    const rows = await this.managedRows.routineRunRowsWithDefinition();
    const runs: Array<{
      run: import("../routines/types").RoutineRun;
      definition: Routine;
      surface: "slack" | "chatgpt";
    }> = [];
    for (const row of rows) {
      const definition = safeJsonParse<Routine | null>(row.definition_json, null);
      if (!definition || definition.contextBindings?.metadata?.managedAgentId !== agentId) continue;
      const run = {
        id: String(row.id),
        routineId: String(row.routine_id),
        triggerId: String(row.trigger_id),
        triggerType: String(
          row.trigger_type || "manual",
        ) as import("../routines/types").RoutineRun["triggerType"],
        status: String(row.status || "queued") as import("../routines/types").RoutineRun["status"],
        startedAt: Number(row.started_at || 0),
        finishedAt: row.finished_at ? Number(row.finished_at) : undefined,
        sourceEventSummary: row.source_event_summary ? String(row.source_event_summary) : undefined,
        backingTaskId: row.backing_task_id ? String(row.backing_task_id) : undefined,
        backingManagedSessionId: row.backing_managed_session_id
          ? String(row.backing_managed_session_id)
          : undefined,
        outputStatus: String(
          row.output_status || "none",
        ) as import("../routines/types").RoutineRun["outputStatus"],
        errorSummary: row.error_summary ? String(row.error_summary) : undefined,
        artifactsSummary: row.artifacts_summary ? String(row.artifacts_summary) : undefined,
        createdAt: Number(row.created_at || 0),
        updatedAt: Number(row.updated_at || 0),
      };
      const surface =
        definition.contextBindings?.chatContext?.channelType === "slack" ||
        run.triggerType === "channel_event"
          ? "slack"
          : "chatgpt";
      runs.push({ run, definition, surface });
    }
    return runs;
  }

  private extractUserKeysFromPayload(payload: unknown): string[] {
    const seen = new Set<string>();
    const visit = (value: unknown, depth = 0): void => {
      if (!value || depth > 3) return;
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1);
        return;
      }
      if (!isRecord(value)) return;

      const candidates = [
        ["requestingUserId", "user"],
        ["userId", "user"],
        ["senderId", "user"],
        ["actorId", "user"],
        ["email", "email"],
        ["senderEmail", "email"],
        ["requestingUserName", "name"],
        ["userName", "name"],
        ["senderName", "name"],
      ] as const;
      for (const [key, prefix] of candidates) {
        const raw = value[key];
        if (typeof raw === "string" && raw.trim()) {
          seen.add(`${prefix}:${raw.trim().toLowerCase()}`);
        }
      }

      for (const nested of Object.values(value)) {
        visit(nested, depth + 1);
      }
    };
    visit(payload);
    return Array.from(seen);
  }
}
