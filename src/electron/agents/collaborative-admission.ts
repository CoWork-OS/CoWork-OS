import type Database from "better-sqlite3";
import type { AgentRole, AgentTeamRun, CreateAgentTeamItemRequest, Task } from "../../shared/types";
import { parseSpawnAgentCount } from "../../shared/spawn-intent-detection";
import { createDecisionService } from "../agent/decisions";
import { createConfiguredJevProvider, isJevActiveHarnessEnabled } from "../agent/jev";
import { throwIfProviderBlocked } from "../agent/llm/provider-error-classifier";
import { LLMProviderFactory } from "../agent/llm/provider-factory";
import { AgentRoleStore } from "./AgentRoleRepository";
import { AgentTeamStore } from "./AgentTeamRepository";
import { AgentTeamItemStore } from "./AgentTeamItemRepository";
import { AgentTeamMemberStore } from "./AgentTeamMemberRepository";
import { AgentTeamRunStore } from "./AgentTeamRunRepository";
import { selectAgentsForTask, type AgentSelectionResult } from "./capabilityMatcher";
import {
  collaborativeExecutionLanes,
  isCollaborativeExecutionTask,
} from "./collaborative-execution";
import { MultitaskLanePlanner } from "./MultitaskLanePlanner";
import { buildSubagentDisplayName } from "./subagent-display-names";

type Lane = Pick<CreateAgentTeamItemRequest, "ownerAgentRoleId" | "title" | "description">;
interface PreparedTeam {
  selection: AgentSelectionResult;
  lanes: Lane[];
}

async function planLanes(task: Task, requestedLaneCount: number) {
  const fullText = task.prompt;
  try {
    const settings = LLMProviderFactory.loadSettings();
    if (!settings.jev || !isJevActiveHarnessEnabled(settings.jev)) {
      return await MultitaskLanePlanner.plan(fullText, {
        requestedLaneCount,
        agentConfig: task.agentConfig,
      });
    }
    const resolution = createConfiguredJevProvider(settings);
    if (resolution) {
      return await MultitaskLanePlanner.plan(fullText, {
        requestedLaneCount,
        decisionProvider: resolution.provider,
        decisionModel: resolution.model,
        decisionService: createDecisionService(resolution.provider, {
          model: resolution.model,
          providerType: resolution.providerType,
          telemetryContext: {
            workspaceId: task.workspaceId,
            taskId: task.id,
            sourceKind: "multitask-lane-planning",
          },
          timeoutMs: Math.min(settings.jev?.timeoutMs ?? 1_500, 1_500),
          maxRetries: 0,
          maxCalls: 1,
          maxConcurrent: 1,
          cache: { enabled: true, ttlMs: 5_000, maxEntries: 4 },
        }),
      });
    }
  } catch (error) {
    throwIfProviderBlocked(error);
    // The local planner needs no model. Do not select a different provider on setup failure.
  }
  return MultitaskLanePlanner.plan(fullText, { requestedLaneCount });
}

/** Prepare everything before publishing a runnable team. No provisional rows can be picked up. */
export async function prepareCollaborativeTeam(
  executionTask: Task,
  roles: AgentRole[],
  isCurrent: () => boolean,
): Promise<PreparedTeam | undefined> {
  // Execution strategy and workspace context may contain lists and routing hints.
  // Only the original request can describe the work the user wants split into lanes.
  const prompt =
    executionTask.userPrompt?.trim() || executionTask.rawPrompt?.trim() || executionTask.prompt;
  const task = { ...executionTask, prompt };
  const multitask = task.agentConfig?.multitaskMode;
  const laneCount = task.agentConfig?.multitaskLaneCount;
  const selection = await selectAgentsForTask(
    prompt,
    roles.filter((role) => role.isActive),
    multitask ? laneCount : (parseSpawnAgentCount(task.prompt) ?? undefined),
    { workspaceId: task.workspaceId, taskId: task.id, sourceKind: "team-selection" },
    task.agentConfig,
  );
  if (!isCurrent()) return;
  const { members, leader } = selection;
  if (!members.length || !members.some((member) => member.id === leader.id)) {
    throw new Error("Select an active team with a leader before starting collaboration.");
  }
  let lanes: Lane[];
  if (multitask) {
    const planned = await planLanes(task, laneCount ?? members.length);
    if (!isCurrent()) return;
    lanes = planned.map(({ title, description }, index) => ({
      title,
      description,
      ownerAgentRoleId: members[index % members.length].id,
    }));
  } else if (isCollaborativeExecutionTask(task)) {
    const reviewer = members.find((member) => member.id !== leader.id) ?? leader;
    lanes = collaborativeExecutionLanes(leader.id, reviewer.id);
  } else {
    lanes = members
      .filter((member) => member.displayName !== "Synthesis")
      .map((role, index) => ({
        title: buildSubagentDisplayName({ role, workerRole: "researcher", index }),
        description: task.prompt,
        ownerAgentRoleId: role.id,
      }));
  }
  if (!lanes.length) throw new Error("Team setup produced no work items.");
  return { selection, lanes };
}

/** Run only inside the transaction that admits this root and writes its first status event. */
export function insertCollaborativeTeam(
  db: Database.Database,
  task: Task,
  prepared: PreparedTeam,
): AgentTeamRun {
  if (!db.inTransaction) throw new Error("Team admission requires a task transaction.");
  const teams = new AgentTeamStore(db);
  const runs = new AgentTeamRunStore(db);
  const members = new AgentTeamMemberStore(db);
  const items = new AgentTeamItemStore(db);
  const roles = new AgentRoleStore(db);
  const previous = runs.findByRootTaskId(task.id);
  if (
    previous &&
    (!previous.rootRunId ||
      previous.rootRunId === (task.runId ?? task.id) ||
      !["failed", "completed", "cancelled"].includes(previous.status))
  ) {
    throw new Error(
      "This task already has a team. Review the existing run before starting a new one.",
    );
  }
  const { selection, lanes } = prepared;
  for (const role of selection.members) {
    const current = roles.findById(role.id);
    if (!current?.isActive || current.updatedAt !== role.updatedAt) {
      throw new Error("A selected role has changed. Review the team and start again.");
    }
  }
  const multitask = task.agentConfig?.multitaskMode;
  const team = teams.create({
    workspaceId: task.workspaceId,
    name: `${multitask ? "Multitask" : "Collab"}-${Date.now()}`,
    description: `${multitask ? "Multitask" : "Collaborative"} team for: ${task.title}`,
    leadAgentRoleId: selection.leader.id,
    maxParallelAgents: multitask
      ? Math.max(2, Math.min(8, task.agentConfig?.multitaskLaneCount ?? selection.members.length))
      : selection.members.length,
  });
  for (const [index, member] of selection.members.entries()) {
    members.add({
      teamId: team.id,
      agentRoleId: member.id,
      memberOrder: (index + 1) * 10,
      isRequired: true,
    });
  }
  const run = runs.create({
    teamId: team.id,
    rootTaskId: task.id,
    status: "running",
    collaborativeMode: true,
  });
  for (const [index, lane] of lanes.entries()) {
    items.create({ ...lane, teamRunId: run.id, status: "todo", sortOrder: (index + 1) * 10 });
  }
  if (
    !teams.findById(team.id) ||
    !runs.findById(run.id) ||
    members.listByTeam(team.id).length !== selection.members.length ||
    items.listByRun(run.id).length !== lanes.length
  ) {
    throw new Error("Unable to save the complete team and its work items.");
  }
  return run;
}

/** Managed sessions can supply a complete team. Reusing its root does not authorize reopening it. */
export function configuredTeamForAdmission(
  db: Database.Database,
  task: Task,
): AgentTeamRun | undefined {
  const run = new AgentTeamRunStore(db).findByRootTaskId(task.id);
  if (!run) return;
  if (
    run.rootRunId &&
    run.rootRunId !== (task.runId ?? task.id) &&
    ["failed", "cancelled", "completed"].includes(run.status)
  )
    return;
  const team = new AgentTeamStore(db).findById(run.teamId);
  const items = new AgentTeamItemStore(db).listByRun(run.id);
  const roles = new AgentRoleStore(db);
  const enabled = (roleId?: string) => !!roleId && !!roles.findById(roleId)?.isActive;
  if (
    run.status !== "running" ||
    run.rootRunId !== (task.runId ?? task.id) ||
    !team?.isActive ||
    team.workspaceId !== task.workspaceId ||
    !enabled(team.leadAgentRoleId) ||
    (run.phase && run.phase !== "dispatch") ||
    !items.length ||
    items.some(
      (item) => item.sourceTaskId || item.status !== "todo" || !enabled(item.ownerAgentRoleId),
    )
  ) {
    throw new Error(
      "The configured team cannot be started. Review its members and current status.",
    );
  }
  return run;
}
