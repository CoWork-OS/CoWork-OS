import type { AgentRole, Task, VerificationVerdict } from "./types";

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

export function isSuccessfulBoardTask(task: Pick<Task, "status" | "terminalStatus">): boolean {
  return task.status === "completed" && (!task.terminalStatus || task.terminalStatus === "ok");
}

export function missionBoardDependencyState(
  task: Pick<Task, "workspaceId" | "status" | "terminalStatus"> | undefined,
  workspaceId: string,
): "ready" | "waiting" | "blocked" {
  if (!task || task.workspaceId !== workspaceId) return "blocked";
  if (isSuccessfulBoardTask(task)) return "ready";
  if (
    ["failed", "cancelled", "completed"].includes(task.status) ||
    task.terminalStatus === "partial_success" ||
    task.terminalStatus === "failed"
  )
    return "blocked";
  return "waiting";
}
