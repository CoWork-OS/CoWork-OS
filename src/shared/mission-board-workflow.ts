import type { AgentRole, Task, VerificationVerdict } from "./types";
import { classifyRunOutcome, type RunSnapshot } from "./run-outcome";

export interface MissionBoardWorkflowConfig {
  reviewerRoleId: string;
  dependencyTaskId?: string;
}

export interface CreateMissionBoardWorkflow extends MissionBoardWorkflowConfig {
  requestId: string;
  workspaceId: string;
  title: string;
  brief: string;
  assigneeRoleId: string;
}

export type MissionBoardWorkflowPhase =
  | "queued"
  | "waiting"
  | "working"
  | "reviewing"
  | "needs_review"
  | "completed"
  | "cancelled";

export interface MissionBoardArtifactEvidence {
  path: string;
  sha256?: string;
}

export interface MissionBoardWorkflowDetails {
  phase: MissionBoardWorkflowPhase;
  dependency?: { id: string; title?: string; status?: Task["status"] };
  worker?: {
    taskId?: string;
    status: string;
    summary?: string;
    artifacts: MissionBoardArtifactEvidence[];
  };
  review?: { taskId?: string; status: string; verdict?: VerificationVerdict; report?: string };
  reason?: string;
}

export const MISSION_BOARD_WORKER_KEY = "board-work";
export const MISSION_BOARD_REVIEW_KEY = "board-review";

export function isMissionBoardRoleEligible(
  role: Pick<AgentRole, "isActive" | "worksOn" | "executionEnvironment">,
): boolean {
  return role.isActive && role.worksOn !== "own_desktop" && !role.executionEnvironment;
}

export function isSuccessfulBoardTask(task: RunSnapshot): boolean {
  return classifyRunOutcome(task).canAdvance;
}

export function missionBoardDependencyState(
  task: (RunSnapshot & Pick<Task, "workspaceId">) | undefined,
  workspaceId: string,
): "ready" | "waiting" | "blocked" {
  if (!task || task.workspaceId !== workspaceId) return "blocked";
  const outcome = classifyRunOutcome(task);
  if (outcome.canAdvance) return "ready";
  return outcome.kind === "active" || outcome.kind === "waiting" ? "waiting" : "blocked";
}
