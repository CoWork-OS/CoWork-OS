import type { Task, WorktreeCheck } from "../../shared/types";
import { SecureSettingsRepository } from "../database/SecureSettingsRepository";

export interface IntegrationProof {
  clientKey: string;
  apiKey: string;
  clientHead: string;
  apiHead: string;
  passed: boolean;
  exitCode?: number;
  checkedAt: number;
  message: string;
}

export interface BranchLink {
  taskId: string;
  workspaceId: string;
  repo: string;
  primaryRepo: string;
  proof?: IntegrationProof;
  pendingRun?: string;
}

/** An integration test is a separate run. It cannot grant an ordinary check.
 * Carry an existing check only across this exact run, on identical inputs. */
export interface ReviewContinuity {
  integrationRunId: string;
  checkedRunId: string;
  revision: string;
  fingerprint: string;
}

export interface BranchLinks {
  targets: BranchLink[];
  continuity?: ReviewContinuity;
}

export const linksKey = (taskId: string) => `related-branches:${taskId}` as const;

export function linkedReviewRun(
  task: Pick<Task, "id" | "runId">,
  fingerprint: string,
  last?: WorktreeCheck,
  settings?: Pick<SecureSettingsRepository, "loadWithStatus">,
): string {
  const runId = task.runId || task.id;
  if (!last || !last.runId || last.runId === runId || last.taskId !== task.id) return runId;
  try {
    const store =
      settings ??
      (SecureSettingsRepository.isInitialized()
        ? SecureSettingsRepository.getInstance()
        : undefined);
    const row = store?.loadWithStatus<BranchLinks>(linksKey(task.id), { recordBaseline: false });
    const receipt = row?.status === "success" ? row.data?.continuity : undefined;
    if (
      receipt?.integrationRunId === runId &&
      receipt.checkedRunId === last.runId &&
      receipt.fingerprint === fingerprint &&
      receipt.revision === last.revision
    ) {
      return last.runId;
    }
  } catch {
    // If the local receipt cannot be read, the previous check stays stale.
  }
  return runId;
}
