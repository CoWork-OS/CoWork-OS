import { usesAutomatedTaskModel } from "../../shared/automated-task-detection";
import type { AgentConfig, AgentRole, Task } from "../../shared/types";
import { LLMProviderFactory } from "./llm/provider-factory";

type ModelTask = Pick<Task, "agentConfig" | "assignedAgentRoleId"> & Partial<Task>;
type RoleModel = Pick<AgentRole, "modelKey" | "providerType"> | null | undefined;
type RoleLookup = (roleId: string) => RoleModel | Promise<RoleModel>;

/**
 * The model config a task runs on: the person's choice for this conversation (`modelPinned`)
 * first, then the bot's own model (its `AgentRole`), otherwise the config as is (the global
 * model, since unpinned task model keys are ignored). The bot's model is applied as a pin that
 * is never stored, so changing the bot's model takes effect on its next turn. A bot that names
 * a model but no provider is not a pin: a bare model key would be forced onto whichever
 * provider is current.
 */
export function effectiveTaskModelConfig(
  agentConfig: AgentConfig | undefined,
  role: Pick<AgentRole, "modelKey" | "providerType"> | null | undefined,
): AgentConfig | undefined {
  if (agentConfig?.modelPinned === true) return agentConfig;
  const modelKey = typeof role?.modelKey === "string" ? role.modelKey.trim() : "";
  if (!modelKey || !role?.providerType) return agentConfig;
  return {
    ...agentConfig,
    providerType: role.providerType,
    modelKey,
    modelPinned: true,
  };
}

/**
 * `effectiveTaskModelConfig`, and for a scheduled or other automated task without a model of
 * its own or of its bot, the "Automated Tasks Model" from Settings. Like a bot's model it is
 * read for each turn and never stored.
 */
export function taskModelConfig(
  task: ModelTask,
  role: Pick<AgentRole, "modelKey" | "providerType"> | null | undefined,
): AgentConfig | undefined {
  const config = effectiveTaskModelConfig(task.agentConfig, role);
  if (config?.modelPinned === true || !usesAutomatedTaskModel(task as Task)) return config;
  const automated = LLMProviderFactory.getAutomatedTaskModel();
  return automated ? { ...config, ...automated, modelPinned: true } : config;
}

/** Whether this task takes its model from that setting, so its sub-agents should too. */
export function followsAutomatedTaskModel(task: ModelTask, role: RoleModel): boolean {
  return (
    usesAutomatedTaskModel(task as Task) &&
    effectiveTaskModelConfig(task.agentConfig, role)?.modelPinned !== true
  );
}

/**
 * `taskModelConfig` for a task, looking its bot up with `lookupRole`. Every
 * task-scoped model resolution (the executor, title generation, composer predictions) goes
 * through this so they agree on the bot's model.
 */
export async function effectiveTaskModelConfigFor(
  task: ModelTask,
  lookupRole: RoleLookup,
): Promise<AgentConfig | undefined> {
  return taskModelConfig(task, await roleOf(task, lookupRole));
}

/**
 * The same without the setting for automated tasks: what a sub-agent is given as its own
 * model. It follows the setting by itself (`AgentConfig.automatedTaskModel`); a stored copy
 * would outlive a change to the setting and give up the fallback providers.
 */
export async function ownTaskModelConfigFor(
  task: ModelTask,
  lookupRole: RoleLookup,
): Promise<AgentConfig | undefined> {
  return effectiveTaskModelConfig(task.agentConfig, await roleOf(task, lookupRole));
}

async function roleOf(task: ModelTask, lookupRole: RoleLookup): Promise<RoleModel> {
  const roleId = task.assignedAgentRoleId;
  try {
    return roleId ? await lookupRole(roleId) : undefined;
  } catch {
    return undefined;
  }
}
