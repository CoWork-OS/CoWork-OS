import type { HandoffDestination } from "../../../shared/agent-handoff";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  withClaudeCodeOptions,
} from "../../../shared/claude-code-runtime";
import { parseGatewayRequester } from "../../../shared/gateway-requester";
import type { AgentConfig, Task, Workspace } from "../../../shared/types";
import { loadPolicies } from "../../admin/policies";
import { resolveConnectedAgentAccess } from "../connected-agents/access";
import { resolveClaudeCodeTaskAccess } from "../claude-code/access";
import { assertClaudeCodeMode } from "../claude-code/admission";
import { ClaudeCodeSettingsManager } from "../claude-code/settings";
import { assertConnectedAgentMode } from "../connected-agents/admission";
import { connectedAgentRuntime, ConnectedAgentsStore } from "../connected-agents/settings";
import { LLMProviderFactory } from "../llm/provider-factory";

/** No runtime handles, per-session grants, hidden prompts, pending jobs or provider history. */
export function continuationConfig(
  task: Task,
  workspace: Workspace,
  isolated: boolean,
): AgentConfig {
  const src = task.agentConfig ?? {};
  const profile = src.accessProfileId || workspace.permissions.accessProfileId;
  return {
    accessProfileId: profile,
    accessCeilingProfileId: src.accessCeilingProfileId,
    inheritedAccessCeilingProfileIds: [
      ...new Set([...(src.inheritedAccessCeilingProfileIds ?? []), ...(profile ? [profile] : [])]),
    ],
    inheritedBotWorksOn: src.inheritedBotWorksOn,
    botContained: src.botContained,
    gatewayContext: src.gatewayContext,
    toolRestrictions: src.toolRestrictions,
    allowedTools: src.allowedTools,
    connectorsOff: src.connectorsOff,
    shellAccess: src.shellAccess,
    readOnlyExecution: src.readOnlyExecution,
    permissionMode: src.permissionMode === "plan" ? "plan" : undefined,
    executionMode: src.executionMode,
    executionModeSource: src.executionModeSource,
    conversationMode: src.conversationMode,
    interactionMode: src.interactionMode,
    maxTokens: src.maxTokens,
    maxTurns: src.maxTurns,
    retainMemory: false,
    autonomousMode: false,
    worktreeMode: isolated ? "worktree" : "local",
    requireWorktree: isolated,
    worktreeCheckCommand: isolated
      ? (src.worktreeCheckCommand ?? src.compareCheckCommand)
      : undefined,
  };
}

export function resolveHandoffRoute(
  task: Task,
  workspace: Workspace,
  target: HandoffDestination,
  isolated: boolean,
) {
  const config = continuationConfig(task, workspace, isolated);
  // The same work goes on with another agent, so the person who asked for it still waits.
  const requester = parseGatewayRequester(task.agentConfig?.gatewayRequester);
  if (requester) config.gatewayRequester = requester;
  if (target.kind === "model") {
    const provider = LLMProviderFactory.getAvailableProviders().find(
      (p) => p.configured && p.type === target.providerType,
    );
    if (!provider)
      throw new Error("This provider isn't connected. Choose another or reconnect it in Settings.");
    const model = LLMProviderFactory.getProviderModelStatus({
      ...LLMProviderFactory.loadSettings(),
      providerType: provider.type,
    }).models.find((m) => m.key === target.modelKey);
    if (!model) throw new Error("This connection no longer offers the selected model.");
    config.providerType = target.providerType;
    config.modelKey = target.modelKey;
    config.modelPinned = true;
    if (target.reasoningEffort) config.modelOptions = { reasoningEffort: target.reasoningEffort };
    const resolved = LLMProviderFactory.resolveTaskModelSelection(config);
    if (resolved.providerType !== target.providerType || resolved.modelKey !== target.modelKey)
      throw new Error("This model would route elsewhere. Choose another connection.");
    return {
      config,
      label: provider.name + " · " + (model.displayName || target.modelKey),
      authority:
        "Uses your existing provider connection. CoWork OS tools follow the current access profile. No automatic backup or previous one-time approvals.",
    };
  }
  if (config.allowedTools || config.toolRestrictions?.length || config.connectorsOff?.length)
    throw new Error(
      "This program cannot enforce the session’s tool restrictions. Choose a connected model.",
    );
  if (target.kind === "claude-code") {
    if (!ClaudeCodeSettingsManager.isEnabled())
      throw new Error("Claude Code isn't enabled. Choose a connected model.");
    assertClaudeCodeMode(task);
    const access = resolveClaudeCodeTaskAccess(task, workspace.permissions, loadPolicies().runtime);
    config.externalRuntime = withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, {
      model: target.model,
      effort: target.effort,
    });
    return {
      config,
      label: "Claude Code · " + (target.model || "default"),
      authority:
        "Your installed Claude Code runs outside the CoWork OS sandbox with " +
        (access === "full" ? "Full access" : "approval prompts") +
        ". It keeps its own history. Sign-in is checked by the program when you send.",
    };
  }
  const agent = ConnectedAgentsStore.get(target.agentId);
  if (!agent?.enabled || agent.status.state !== "ready")
    throw new Error("The agent isn't ready. Check it in Settings or choose a connected model.");
  assertConnectedAgentMode(task, agent.name, agent.program);
  const access = resolveConnectedAgentAccess(agent, workspace.permissions, loadPolicies().runtime);
  config.externalRuntime = connectedAgentRuntime(target.agentId, target.choices);
  return {
    config,
    label: agent.name,
    authority:
      access === "ask"
        ? "This installed program runs outside the CoWork OS sandbox and asks you before every change. The original conversation stays here."
        : "This installed program uses Full access outside the CoWork OS sandbox. It can change files and use the network. The original conversation stays here.",
  };
}
