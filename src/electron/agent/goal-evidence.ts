import { realpathSync } from "node:fs";
import path from "node:path";
import {
  projectApplicationOperation,
  type ApplicationOperation,
} from "../../shared/application-execution";
import { validGoalCompletionChecks } from "../../shared/goal-slash-command";
import type {
  GoalCheckResult,
  AgentConfig,
  PersistentTaskGoalConfig,
  Task,
  Workspace,
} from "../../shared/types";
import { WorkspaceArtifactEvidenceInspector } from "../sessions/WorkspaceArtifactEvidenceInspector";

const artifacts = new WorkspaceArtifactEvidenceInspector();

export class GoalCommandEvidence {
  private generation = 0;
  private attempts = new Map<string, { token: symbol; passed: boolean; checkedAt: number }>();

  begin(
    goal: PersistentTaskGoalConfig,
    workspacePath: string,
    tool: string,
    input: unknown,
    mutates: boolean,
  ) {
    const options = input as
      | { command?: unknown; cwd?: string; background?: boolean; env?: unknown }
      | undefined;
    const command = typeof options?.command === "string" ? options.command.trim() : undefined;
    let exact =
      tool === "run_command" &&
      !options?.background &&
      !options?.env &&
      goal.checks?.some((check) => check.type === "command" && check.target === command);
    if (exact && options?.cwd) {
      try {
        exact =
          realpathSync(path.resolve(workspacePath, options.cwd)) === realpathSync(workspacePath);
      } catch {
        exact = false;
      }
    }
    if (!exact || !command) {
      if (mutates || tool === "run_command") this.reset();
      return undefined;
    }

    const token = Symbol();
    const generation = this.generation;
    this.attempts.set(command, { token, passed: false, checkedAt: Date.now() });
    return (result: unknown) => {
      if (generation !== this.generation || this.attempts.get(command)?.token !== token) return;
      const receipt = result as
        | { success?: boolean; exitCode?: number; background?: boolean }
        | undefined;
      const passed = receipt?.success === true && receipt.exitCode === 0 && !receipt.background;
      this.attempts.set(command, { token, passed, checkedAt: Date.now() });
    };
  }

  reset(): void {
    this.generation++;
    this.attempts.clear();
  }

  get(command: string) {
    return this.attempts.get(command);
  }
}

export function evaluateGoalChecks(
  goal: PersistentTaskGoalConfig,
  taskId: string,
  workspace: Pick<Workspace, "id" | "path" | "permissions">,
  commands: GoalCommandEvidence,
  operations: ApplicationOperation[],
  now = Date.now(),
  isProvisionalArtifact?: (absolutePath: string) => boolean,
): GoalCheckResult[] {
  if (!validGoalCompletionChecks(goal.checks)) return [];
  return goal.checks.map((check) => {
    const base = { check, checkedAt: now, passed: false };
    if (check.type === "command") {
      const receipt = commands.get(check.target);
      return receipt?.passed
        ? {
            ...base,
            passed: true,
            checkedAt: receipt.checkedAt,
            detail: "Foreground command exited with code 0.",
          }
        : {
            ...base,
            detail: "No current successful exit for this exact command in the workspace root.",
          };
    }
    if (check.type === "readback") {
      const operation = operations
        .filter(
          ({ request, supersededBy, createdAt }) =>
            !supersededBy &&
            request.taskId === taskId &&
            request.workspaceId === workspace.id &&
            request.capability === check.target &&
            createdAt >= goal.createdAt,
        )
        .sort(
          (left, right) => right.createdAt - left.createdAt || right.updatedAt - left.updatedAt,
        )[0];
      const verification = operation?.verificationResult;
      if (
        operation &&
        verification?.status === "verified" &&
        Boolean(verification.evidence?.length) &&
        verification.checkedAt >= operation.createdAt &&
        verification.checkedAt <= now &&
        (verification.expiresAt === undefined || verification.expiresAt > now) &&
        operation.cancellation === "none" &&
        projectApplicationOperation(operation, now).status === "complete"
      ) {
        return {
          ...base,
          passed: true,
          checkedAt: verification.checkedAt,
          detail: "Verified application readback.",
          operationId: operation.id,
        };
      }
      return {
        ...base,
        detail: "No current verified readback for this task and capability.",
        operationId: operation?.id,
      };
    }

    const isJson = check.target.toLowerCase().endsWith(".json");
    const file = isJson
      ? artifacts.snapshot(workspace, check.target)
      : artifacts.inspect(workspace, check.target);
    if (file.status !== "present") {
      return {
        ...base,
        detail:
          file.status === "missing" ? "File is missing." : `File unavailable (${file.reason}).`,
      };
    }
    if (isProvisionalArtifact?.(file.path)) {
      return { ...base, detail: "The file is still an unchanged workspace scaffold." };
    }
    if (!file.size) return { ...base, detail: "File is empty." };
    if (isJson) {
      try {
        const data = (file as typeof file & { data?: Buffer }).data;
        if (!data) throw new Error("Missing inspected bytes");
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
      } catch {
        return { ...base, detail: "File contains invalid JSON." };
      }
    }
    return {
      ...base,
      passed: true,
      sha256: file.sha256,
      detail: `${isJson ? "Valid JSON" : "Nonempty file"} · ${file.size} bytes`,
    };
  });
}

export function settleGoal(
  goal: PersistentTaskGoalConfig,
  evidence: GoalCheckResult[],
  summary: string,
  terminalStatus: Task["terminalStatus"],
  now = Date.now(),
): PersistentTaskGoalConfig {
  const canComplete =
    (terminalStatus === undefined || terminalStatus === "ok") &&
    !/^GOAL BLOCKED:/i.test(summary.trim()) &&
    Boolean(goal.checks?.length) &&
    evidence.length === goal.checks?.length &&
    evidence.every((entry) => entry.passed);
  return {
    ...goal,
    evidence,
    updatedAt: now,
    status: canComplete ? "completed" : "paused",
    completedAt: canComplete ? now : undefined,
    pausedAt: canComplete ? undefined : now,
  };
}

/** The daemon can still downgrade a run after the executor submits its check evidence. */
export function requireSuccessfulGoalTaskOutcome(
  config: AgentConfig | undefined,
  terminalStatus: Task["terminalStatus"],
): AgentConfig | undefined {
  const goal = config?.goalMode;
  if (goal?.status !== "completed" || !terminalStatus || terminalStatus === "ok") return config;
  return { ...config, goalMode: settleGoal(goal, goal.evidence ?? [], "", terminalStatus) };
}

export function withGoalOutcomeSummary(summary: string, goal: AgentConfig["goalMode"]): string {
  if (!goal) return summary;
  const passed = goal.evidence?.filter((check) => check.passed).length ?? 0;
  const count = goal.checks?.length ?? 0;
  const outcome = count
    ? `${passed}/${count} checks passed.`
    : "Add completion checks with /goal checks.";
  const answer = summary.replace(
    /^\s*(?:GOAL (?:COMPLETE|BLOCKED):\s*|Goal (?:completed|paused)\. [^\n]*\n*)/i,
    "",
  );
  return [`Goal ${goal.status}. ${outcome}`, answer].filter(Boolean).join("\n\n");
}
