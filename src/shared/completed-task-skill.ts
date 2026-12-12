import { classifyRunOutcome } from "./run-outcome";
import type { Task } from "./types";

export interface SkillDraftContent {
  name: string;
  description: string;
  prompt: string;
}

export interface ApprovedTaskSkillVersion extends SkillDraftContent {
  version: number;
  sourceTaskId: string;
  approvedAt: number;
  restoredFrom?: number;
}

export interface CompletedTaskSkillHistory {
  originTaskId: string;
  versions: ApprovedTaskSkillVersion[];
}

export interface CompletedTaskSkillDraft {
  id: string;
  workspaceName: string;
  content: SkillDraftContent;
  currentDigest: string | null;
  versions: ApprovedTaskSkillVersion[];
}

export interface ApproveCompletedTaskSkill {
  taskId: string;
  id: string;
  currentDigest: string | null;
  change: { content: SkillDraftContent } | { restoreVersion: number };
}

export function canSaveCompletedTaskAsSkill(task: Task): boolean {
  return (
    classifyRunOutcome(task).canAdvance &&
    Boolean(task.completedAt) &&
    (!task.agentConfig?.goalMode ||
      ["completed", "cleared"].includes(task.agentConfig.goalMode.status))
  );
}
