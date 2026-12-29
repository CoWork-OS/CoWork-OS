import { getLlmModelReasoningEfforts } from "../../shared/llm-model-selection";
import { isPersonalRuntime, type ConnectedAgentChoices } from "../../shared/connected-agents";
import type { AgentConfig, Task } from "../../shared/types";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import { redactSecrets } from "../memory/sensitive-content";
import { trailingBackgroundCommand } from "../agent/tools/trailing-background-command";

/** Recheck the picker against the current catalog before persisting a task or naming it.
 * The runtime can fall back for an old conversation whose provider has disappeared. A new
 * draft must stay in the composer instead of sending its prompt to another account.
 */
export function checkDraftModel(config?: AgentConfig): void {
  if (!config?.modelPinned) return;
  const { providerType, modelKey, modelOptions } = config;
  if (!modelKey || !providerType || config.externalRuntime || config.llmProfileForced) {
    throw new Error("Choose one model or program for this draft before sending.");
  }
  const available = LLMProviderFactory.getAvailableProviders().some(
    (provider) => provider.type === providerType && provider.configured,
  );
  if (!available) {
    throw new Error("This draft’s provider is unavailable. Reconnect it or choose another model.");
  }
  const settings = LLMProviderFactory.loadSettings();
  const status = LLMProviderFactory.getProviderModelStatus({ ...settings, providerType });
  const model = status.models.find((entry) => entry.key === modelKey);
  if (!model) {
    throw new Error("This draft’s model is no longer available. Choose another model to continue.");
  }
  const effort = modelOptions?.reasoningEffort;
  const offered =
    model.reasoningEfforts ??
    getLlmModelReasoningEfforts(providerType, modelKey, settings.openai?.authMethod);
  if (effort && !offered.includes(effort)) {
    throw new Error("The selected model no longer offers this effort. Choose the model again.");
  }
}

/** Do not silently drop a saved model or effort if the program's offer changed
 * between selecting it and creating this candidate. */
export function checkComparisonAgentOptions(
  requested?: ConnectedAgentChoices,
  accepted?: ConnectedAgentChoices,
) {
  if (Object.entries(requested ?? {}).some(([id, value]) => accepted?.[id] !== value))
    throw new Error(
      "The agent’s choices changed. Choose its model or effort again before comparing.",
    );
}

/** Desktop task creation inserts directly into the repository. Carry the requested check
 * through the same success criteria and approved tool execution used by daemon tasks.
 */
export function draftComparisonCriteria(config?: AgentConfig): Pick<Task, "successCriteria"> {
  const single = config?.worktreeCheckCommand?.trim();
  const command = single || config?.compareCheckCommand?.trim();
  if (
    config?.compareGroupId &&
    config.externalRuntime &&
    (!command || config.executionEnvironment || !isPersonalRuntime(config))
  ) {
    throw new Error(
      "Comparing installed programs requires a shared check and a supported program on this computer.",
    );
  }
  if (!command) return {};
  if (
    /[\r\n\0]/.test(command) ||
    command.length > 500 ||
    redactSecrets(command).count ||
    trailingBackgroundCommand(command) !== undefined
  )
    throw new Error(
      "Provide one foreground check without credentials. It must return an exit status.",
    );
  if (single) {
    if (
      config?.compareGroupId ||
      config?.compareVariant ||
      config?.compareCheckCommand ||
      config?.executionEnvironment ||
      !(config?.worktreeBaseCommit || config?.worktreeRepositories?.length) ||
      config.worktreeMode !== "worktree"
    )
      throw new Error(
        "A branch check requires a single isolated checkout on this computer with a starting commit.",
      );
    // Installed programs complete outside the native command runner. Branch review reads
    // worktreeCheckCommand and asks for a fresh approved check of the reviewed commit.
    if (config.externalRuntime) return {};
    if (config.executionMode && config.executionMode !== "execute")
      throw new Error("Choose Do to run a branch check or clear the check command.");
    return { successCriteria: { type: "shell_command", command } };
  }
  if (
    !config?.compareGroupId ||
    !config.compareVariant ||
    !config.worktreeBaseCommit ||
    config.worktreeMode !== "worktree"
  ) {
    throw new Error("A comparison check requires an isolated variant with a starting commit.");
  }
  // Both candidates keep the identical command. Installed runtimes bypass the
  // native verifier. Only an explicit Run checks in Branch review can run theirs.
  if (config.externalRuntime) return {};
  return { successCriteria: { type: "shell_command", command } };
}
