import type { AgentConfig, ExecutionMode, HumanInputPolicy } from "./types";

const HUMAN_INPUT_POLICIES = new Set<HumanInputPolicy>([
  "none",
  "hard_blockers",
  "structured_plan",
  "legacy_interactive",
]);

export function isHumanInputPolicy(value: unknown): value is HumanInputPolicy {
  return typeof value === "string" && HUMAN_INPUT_POLICIES.has(value as HumanInputPolicy);
}

export function resolveHumanInputPolicy(input: {
  agentConfig?: Pick<
    AgentConfig,
    "allowUserInput" | "humanInputPolicy" | "executionMode" | "autonomousMode"
  >;
  executionMode?: ExecutionMode;
}): HumanInputPolicy {
  const agentConfig = input.agentConfig;
  if (isHumanInputPolicy(agentConfig?.humanInputPolicy)) {
    return agentConfig.humanInputPolicy;
  }

  if (agentConfig?.allowUserInput === false) {
    return "none";
  }

  const executionMode = input.executionMode ?? agentConfig?.executionMode ?? "execute";
  if (executionMode === "plan" || executionMode === "debug") {
    return "structured_plan";
  }

  return "hard_blockers";
}

export function allowsStructuredHumanInput(policy: HumanInputPolicy): boolean {
  return policy === "structured_plan" || policy === "legacy_interactive";
}

/** Project workers can ask for a decision only when the project graph opts them in. */
export function allowsProjectInput(config?: AgentConfig): boolean {
  const project = config?.workspaceProjectTask;
  return Boolean(
    project?.projectId &&
    project.runId &&
    project.key &&
    config?.executionMode === "execute" &&
    config.allowUserInput === true &&
    config.humanInputPolicy === "structured_plan" &&
    !config.autonomousMode,
  );
}

export function allowsClarifyingHumanInput(policy: HumanInputPolicy): boolean {
  return policy === "structured_plan" || policy === "legacy_interactive";
}

export function allowsHardBlockerHumanInput(policy: HumanInputPolicy): boolean {
  return policy !== "none";
}
