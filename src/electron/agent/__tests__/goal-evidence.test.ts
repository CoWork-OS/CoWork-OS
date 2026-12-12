import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApplicationOperation } from "../../../shared/application-execution";
import type { PersistentTaskGoalConfig, Workspace } from "../../../shared/types";
import {
  evaluateGoalChecks,
  GoalCommandEvidence,
  requireSuccessfulGoalTaskOutcome,
  settleGoal,
  withGoalOutcomeSummary,
} from "../goal-evidence";

let folder: string;
let workspace: Pick<Workspace, "id" | "path" | "permissions">;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), "cowork-goal-evidence-"));
  workspace = {
    id: "work",
    path: folder,
    permissions: { read: true, write: true, delete: false, shell: true },
  };
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const now = 10_000;
const goal: PersistentTaskGoalConfig = {
  objective: "Deliver the report",
  status: "active",
  createdAt: 1,
  updatedAt: 1,
  checks: [
    { type: "command", target: "npm test" },
    { type: "artifact", target: "report.json" },
    { type: "readback", target: "reports.read" },
  ],
};

function readback(overrides: Partial<ApplicationOperation> = {}): ApplicationOperation {
  return {
    request: { taskId: "task", workspaceId: "work", capability: "reports.read" },
    result: {
      kind: "record",
      summary: "Found the requested report.",
      resources: [{ kind: "remote_entity", system: "reports", identity: "report" }],
      unmetCriteria: [],
    },
    id: "actual-operation",
    route: { id: "reports.connector" },
    verification: "verified",
    verificationResult: {
      status: "verified",
      summary: "Read back the saved report.",
      checkedAt: 1000,
      evidence: [{ source: "readback", claim: "Recorded report exists" }],
    },
    execution: "completed",
    cancellation: "none",
    createdAt: 100,
    updatedAt: 1000,
    ...overrides,
  } as ApplicationOperation;
}

describe("persistent goal evidence", () => {
  it("pauses when the assistant declares success without evidence or the task is best-effort", () => {
    const unmet = evaluateGoalChecks(goal, "task", workspace, new GoalCommandEvidence(), [], now);
    expect(settleGoal(goal, unmet, "GOAL COMPLETE: done", "ok", now).status).toBe("paused");
    expect(settleGoal({ ...goal, checks: [] }, [], "GOAL COMPLETE: done", "ok", now).status).toBe(
      "paused",
    );
    expect(
      settleGoal(
        goal,
        unmet.map((result) => ({ ...result, passed: true })),
        "GOAL COMPLETE: done",
        "partial_success",
        now,
      ).status,
    ).toBe("paused");
  });

  it("requires current runtime receipts and exposes only their verification metadata", () => {
    const commands = new GoalCommandEvidence();
    commands.begin(
      goal,
      workspace.path,
      "run_command",
      { command: "npm test" },
      true,
    )?.({ success: true, exitCode: 0 });
    writeFileSync(path.join(folder, "report.json"), '{"private":"content"}');
    const evidence = evaluateGoalChecks(goal, "task", workspace, commands, [readback()], now);
    expect(evidence.map(({ passed }) => passed)).toEqual([true, true, true]);
    expect(evidence[1].sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(evidence)).not.toContain("private");
    expect(evidence[2].operationId).toBe("actual-operation");
    expect(settleGoal(goal, evidence, "Report ready", "ok", now).status).toBe("completed");
    expect(settleGoal(goal, evidence, "GOAL BLOCKED: awaiting review", "ok", now).status).toBe(
      "paused",
    );
  });

  it("invalidates an older command receipt after mutation and rejects unrelated execution modes", () => {
    const commands = new GoalCommandEvidence();
    const begin = (input: object) =>
      commands.begin(goal, workspace.path, "run_command", input, true);
    expect(begin({ command: "echo npm test" })).toBeUndefined();
    expect(begin({ command: "npm test", cwd: ".." })).toBeUndefined();
    expect(begin({ command: "npm test", background: true })).toBeUndefined();
    expect(begin({ command: "npm test", env: { PATH: "/tmp" } })).toBeUndefined();
    const good = begin({ command: "npm test" });
    expect(good).toBeTypeOf("function");
    good?.({ success: true, exitCode: 0 });
    expect(commands.get("npm test")?.passed).toBe(true);
    begin({ command: "npm test" })?.({ success: true, exitCode: 1 });
    expect(commands.get("npm test")?.passed).toBe(false);
    const inFlight = begin({ command: "npm test" });
    commands.begin(goal, workspace.path, "write_file", {}, true);
    inFlight?.({ success: true, exitCode: 0 });
    expect(commands.get("npm test")).toBeUndefined();
  });

  it("excludes an unchanged artifact scaffold even when it is valid JSON", () => {
    writeFileSync(path.join(folder, "report.json"), "{}");
    const evidence = evaluateGoalChecks(
      goal,
      "task",
      workspace,
      new GoalCommandEvidence(),
      [],
      now,
      (filename) => filename.endsWith("/report.json"),
    );
    expect(evidence[1]).toMatchObject({
      passed: false,
      detail: "The file is still an unchanged workspace scaffold.",
    });
  });

  it("pauses an otherwise verified goal when the final task gate downgrades the outcome", () => {
    const goalMode = { ...goal, status: "completed" as const, completedAt: now };
    const downgraded = requireSuccessfulGoalTaskOutcome({ goalMode }, "partial_success")?.goalMode;
    expect(downgraded).toMatchObject({ status: "paused", completedAt: undefined });
    expect(withGoalOutcomeSummary("Goal completed. 3/3 checks passed.\n\nReport", downgraded)).toBe(
      "Goal paused. 0/3 checks passed.\n\nReport",
    );
  });

  it("rejects invalid JSON and symlinks", () => {
    const report = path.join(folder, "report.json");
    writeFileSync(report, "{invalid");
    const evaluate = () =>
      evaluateGoalChecks(goal, "task", workspace, new GoalCommandEvidence(), [], now)[1];
    expect(evaluate()).toMatchObject({ passed: false, detail: "File contains invalid JSON." });
    writeFileSync(path.join(folder, "real.json"), "{}");
    rmSync(report);
    symlinkSync("real.json", report);
    expect(evaluate()).toMatchObject({ passed: false });
  });

  it("rejects previous-goal, unrelated, expired, superseded, and later unverified connector records", () => {
    const older = readback({ createdAt: 0 });
    const foreign = readback({ request: { ...readback().request, workspaceId: "other" } });
    const expired = readback({
      verificationResult: { ...readback().verificationResult!, expiresAt: now },
    });
    const superseded = readback({ supersededBy: "newer" });
    const pending = readback({
      id: "latest",
      createdAt: 2000,
      execution: "running",
      verification: "pending",
    });
    const evaluate = (operations: ApplicationOperation[]) =>
      evaluateGoalChecks(goal, "task", workspace, new GoalCommandEvidence(), operations, now)[2];
    expect(evaluate([older, foreign, expired, superseded]).passed).toBe(false);
    expect(evaluate([readback({ result: undefined })]).passed).toBe(false);
    expect(
      evaluate([
        readback({ verificationResult: { ...readback().verificationResult!, evidence: [] } }),
      ]).passed,
    ).toBe(false);
    expect(evaluate([readback(), pending])).toMatchObject({ passed: false, operationId: "latest" });
  });
});
