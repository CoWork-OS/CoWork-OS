/**
 * The agent config of a task a Routine workflow step starts. The step's prompt can quote text
 * that did not come from the person who wrote the routine: the output of earlier agent steps,
 * the output of connector, MCP and webhook steps (an email that was read, a web response), and
 * the payload of the trigger that started the run. A task that starts with such text in its
 * prompt starts marked as having read untrusted content.
 */
import type { AccessProfileId } from "../../../shared/access-profiles";
import type { AgentConfig, SensitiveSourceRef } from "../../../shared/types";

/** Where the text a step's prompt quotes came from. */
export interface RoutineStepTextSources {
  /** Agent tasks earlier steps started: the new task takes on what those tasks had read. */
  taskIds: string[];
  /** Operations of the earlier non-agent steps whose output is quoted, e.g. `gmail.search`. */
  stepKinds: string[];
  /** Operation of the trigger whose payload is quoted, e.g. `gmail.new_email`. */
  triggerKind?: string;
}

/** What an agent-backed workflow step asks for when it starts its task. */
export interface RoutineStepAgentTask {
  accessProfileId?: AccessProfileId;
  /** A read-only summary runs as a chat turn. */
  readOnlySummary?: boolean;
  textFrom?: RoutineStepTextSources;
}

/** The slice of the daemon the config needs. */
export interface RoutineStepSourceCarrier {
  withUntrustedSourcesOf(
    agentConfig: AgentConfig | undefined,
    taskIds: readonly string[] | undefined,
  ): AgentConfig | undefined;
}

// A source is named for the kind of step only: a catalog operation id, never the step's
// output, a URL or anything else the content could choose.
const OPERATION_ID = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

function stepKindName(operation: string | undefined): string {
  const id = String(operation ?? "");
  return id.length <= 64 && OPERATION_ID.test(id) ? id : "step";
}

/** The untrusted sources that stand for the non-agent text a step's prompt quotes. */
export function routineStepSources(
  textFrom: RoutineStepTextSources | undefined,
): SensitiveSourceRef[] {
  if (!textFrom) return [];
  const source = (path: string, sourceLabel: string): SensitiveSourceRef => ({
    path,
    sourceKind: "unknown",
    trustLevel: "untrusted",
    sourceLabel,
    metadata: { tool: "routine_workflow" },
  });
  const names = new Set<string>();
  const sources: SensitiveSourceRef[] = [];
  if (textFrom.triggerKind !== undefined) {
    sources.push(
      source(`routine-trigger://${stepKindName(textFrom.triggerKind)}`, "routine trigger"),
    );
  }
  for (const kind of textFrom.stepKinds) {
    const name = `routine-step://${stepKindName(kind)}`;
    if (names.has(name)) continue;
    names.add(name);
    sources.push(source(name, "routine step"));
  }
  return sources;
}

/**
 * The config both runtimes (the desktop app and the headless runner) give a workflow step's
 * task: access profile, chat mode for a read-only summary, and the untrusted sources of the
 * text its prompt quotes. One function, so no runtime can leave the sources out.
 */
export function routineStepAgentConfig(
  daemon: RoutineStepSourceCarrier,
  step: RoutineStepAgentTask,
): AgentConfig {
  const quoted = routineStepSources(step.textFrom);
  const base: AgentConfig = {
    ...(step.accessProfileId ? { accessProfileId: step.accessProfileId } : {}),
    ...(step.readOnlySummary ? { interactionMode: { mode: "chat" as const } } : {}),
    ...(quoted.length > 0 ? { initialUntrustedSources: quoted } : {}),
  };
  return daemon.withUntrustedSourcesOf(base, step.textFrom?.taskIds) ?? base;
}
