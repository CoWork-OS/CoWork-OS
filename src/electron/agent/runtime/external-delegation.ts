import { createHash } from "node:crypto";
import {
  EXTERNAL_RUNTIME_AGENT_LABELS,
  normalizeExternalRuntimeAgent,
  type ExternalRuntimeAgent,
  type ExternalRuntimeConfig,
  type Task,
  type WorkerRoleKind,
  type Workspace,
} from "../../../shared/types";
import { loadPolicies } from "../../admin/policies";
import { redactSecrets } from "../../memory/sensitive-content";
import { assertAcpxExecutionAuthority } from "../AcpxRuntimeRunner";
import { MAX_APPROVAL_PREVIEW_LENGTH } from "../../../shared/approval-draft-presentation";
import type { AgentDaemon } from "../daemon";
import { claudeCodeErrors } from "../claude-code/errors";
import { claudeCodeTurnPermits } from "../claude-code/provenance";
import { ClaudeCodeSettingsManager } from "../claude-code/settings";
import { isReadOnlyWorkerRole } from "./worker-role-registry";

export type SpawnAgentRuntimeMode = "native" | "acpx";
export type SpawnAgentRuntimeAgent = ExternalRuntimeAgent;

/** Only structured fields can propose a route. A proposal conveys no permission. */
export function resolveSpawnAgentExternalRuntime(input: {
  runtime?: SpawnAgentRuntimeMode;
  runtime_agent?: SpawnAgentRuntimeAgent;
  acp_agent_id?: string;
}): ExternalRuntimeConfig | undefined {
  if (input.runtime === undefined || input.runtime === "native") {
    if (input.runtime_agent !== undefined) {
      throw new Error('An external runtime_agent requires runtime "acpx".');
    }
    return undefined;
  }
  const agent =
    typeof input.runtime_agent === "string"
      ? normalizeExternalRuntimeAgent(input.runtime_agent)
      : undefined;
  if (input.runtime !== "acpx" || !agent || input.acp_agent_id?.trim()) {
    throw new Error("Choose one supported external runtime and agent, or a registered ACP agent.");
  }
  return {
    kind: "acpx",
    agent,
    sessionMode: "persistent",
    outputMode: "json",
    // The model cannot grant the CLI authority from a title, prompt, or autonomous mode.
    permissionMode: "deny-all",
  };
}

/** Keep private parent context and unrelated findings out of the external brief. */
export function externalDelegationBrief(prompt: string): string {
  const brief = redactSecrets(prompt).text.replace(/\r\n?/g, "\n").trim();
  if (!brief || brief.length > MAX_APPROVAL_PREVIEW_LENGTH) {
    throw new Error("Provide a non-empty external brief short enough to review in full.");
  }
  return brief;
}

type ConsentService = Pick<
  AgentDaemon,
  "getTaskConsentAuthority" | "requestApproval" | "getTaskById"
>;

export async function approveExternalDelegation(
  daemon: ConsentService,
  taskId: string,
  workspace: Workspace,
  request: {
    externalRuntime: ExternalRuntimeConfig;
    workerRole: WorkerRoleKind;
    contractedPrompt: string;
  },
  signal?: AbortSignal,
): Promise<void> {
  const { externalRuntime: runtime, workerRole, contractedPrompt: brief } = request;
  const target = EXTERNAL_RUNTIME_AGENT_LABELS[runtime.agent];
  const isClaudeCode = runtime.agent === "claude";
  if (isClaudeCode && !ClaudeCodeSettingsManager.isEnabled()) throw claudeCodeErrors.disabled();
  if (isClaudeCode && !claudeCodeTurnPermits.isPersonStarted(taskId)) {
    throw claudeCodeErrors.notPersonStarted();
  }
  const { id: workspaceId, path: workspacePath } = workspace;
  const details = {
    tool: "spawn_agent",
    params: {
      runtime: runtime.kind,
      runtime_agent: runtime.agent,
      workerRole,
      workspaceId: workspace.id,
      permissionMode: runtime.permissionMode,
      briefHash: createHash("sha256").update(brief).digest("hex"),
    },
    approvalPreview: { label: "External agent brief", text: brief },
    approvalReviewPermissions: [
      `Start ${target} as ${workerRole} in ${workspace.path} with Full access. This CLI can read local data and use its own provider. CoWork OS will deny additional CLI permission requests.`,
    ],
  };

  const authority = async () => {
    if (
      signal?.aborted ||
      typeof daemon.getTaskConsentAuthority !== "function" ||
      typeof daemon.requestApproval !== "function"
    )
      return null;
    const task: Task | null | undefined = await daemon.getTaskById(taskId);
    if (
      !task ||
      workspace.id !== workspaceId ||
      workspace.path !== workspacePath ||
      task.workspaceId !== workspaceId ||
      task.workerRole === "web_researcher" ||
      !["planning", "executing"].includes(task.status) ||
      isReadOnlyWorkerRole(task.workerRole, task.agentConfig) ||
      task.agentConfig?.readOnlyExecution ||
      task.agentConfig?.interactionMode?.mode === "chat" ||
      workerRole === "web_researcher" ||
      isReadOnlyWorkerRole(workerRole)
    )
      return null;
    assertAcpxExecutionAuthority(workspace.permissions, loadPolicies().runtime);
    const runId = task.runId;
    // This answer starts one external agent with this brief, so any rule change voids it.
    const fingerprint = await daemon.getTaskConsentAuthority(taskId, details, "data_export", {
      everyRule: true,
    });
    return fingerprint ? JSON.stringify([runId, task.workerRole, fingerprint]) : null;
  };

  const before = await authority();
  const approved =
    before &&
    !signal?.aborted &&
    (await daemon.requestApproval(
      taskId,
      "data_export",
      `Send this brief to ${target} and start an external child task in ${workspace.name}?`,
      details,
      { allowAutoApprove: false, requireExplicitApproval: true, noStandingApproval: true, signal },
    ));
  if (!approved || (await authority()) !== before || signal?.aborted) {
    throw new Error("External delegation was not approved for this task, role and workspace.");
  }
  // The child may start once, with exactly the brief the person just approved.
  if (isClaudeCode && !claudeCodeTurnPermits.permitBrief(taskId, brief)) {
    throw claudeCodeErrors.notPersonStarted();
  }
}
