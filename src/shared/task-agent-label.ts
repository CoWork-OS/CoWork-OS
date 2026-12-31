import { EXTERNAL_RUNTIME_AGENT_LABELS, normalizeExternalRuntimeAgent, type Task } from "./types";

/** A display label only. Do not copy launch options or a runnable runtime into a list row. */
export function taskAgentLabelFromFields(
  kind: unknown,
  name: unknown,
  model: unknown,
): string | undefined {
  if (kind === "acpx") {
    const agent = normalizeExternalRuntimeAgent(name);
    return agent && EXTERNAL_RUNTIME_AGENT_LABELS[agent];
  }
  const label = kind === "agent" ? name : model;
  return typeof label === "string" ? label.trim().slice(0, 80) || undefined : undefined;
}

export function taskAgentLabel(task: Task): string | undefined {
  const runtime = task.agentConfig?.externalRuntime;
  return (
    taskAgentLabelFromFields(
      runtime?.kind,
      runtime?.kind === "agent" ? runtime.name : runtime?.agent,
      task.agentConfig?.modelPinned ? task.agentConfig.modelKey : undefined,
    ) ?? task.sidebarAgentLabel
  );
}
