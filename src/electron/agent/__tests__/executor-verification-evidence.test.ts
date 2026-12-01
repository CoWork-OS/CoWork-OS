import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExternalStepVerification, VerificationEvidenceEntry } from "../../../shared/types";
import { buildMemoryExecutionReceipt } from "../../memory/repo/memory-repo-execution-receipt";
import { TaskExecutor } from "../executor";
import { SessionRuntime } from "../runtime/SessionRuntime";

function harness(result = { success: true, exitCode: 0, stdout: "", stderr: "" }) {
  const entries: VerificationEvidenceEntry[] = [];
  const runtime = Object.create(SessionRuntime.prototype) as Any;
  runtime.state = { verification: { verificationEvidenceEntries: entries }, worker: {} };
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = { id: "task-verification" };
  executor.workspace = { path: os.tmpdir() };
  executor.daemon = {};
  executor.emitEvent = vi.fn();
  executor.canReadWorkspacePath = vi.fn().mockReturnValue(true);
  executor.getSessionRuntime = () => runtime;
  executor.toolRegistry = { executeTool: vi.fn().mockResolvedValue(result) };
  return {
    entries,
    executor,
    verify: (verification: ExternalStepVerification) =>
      executor.runStepExternalVerification(verification) as Promise<{
        success: boolean;
        message: string;
      }>,
    receipt: () =>
      buildMemoryExecutionReceipt({
        status: "completed",
        terminalStatus: "ok",
        evidenceBundle: { entries },
      }),
  };
}

describe("runtime verification evidence for memory", () => {
  const temporaryDirectories: string[] = [];
  afterEach(() => {
    for (const directory of temporaryDirectories.splice(0)) {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("sends actual tool counts and distinguishes unverified, verified, and missing artifacts to JEV", async () => {
    const { executor } = harness();
    const decide = vi.fn().mockResolvedValue({ status: "unavailable" });
    executor.getJevP2DecisionService = () => ({
      getProvider: () => ({}),
      getModel: () => "fixture",
      decide,
    });
    executor.cachedLlmSettings = {
      jev: { enabled: true, harnessEnabled: true, toolReviewMode: "active" },
    };
    executor.abortController = new AbortController();
    executor.toolUsageCounts = new Map();
    for (const name of ["read_file", "write_file", "read_file"]) executor.recordToolUsage(name);
    const review = async () => {
      executor.jevOutputGuardrailAttempts = 0;
      await executor.evaluateJevOutputGuardrail({
        output: "The report is ready.",
        contextLabel: "step",
      });
      return decide.mock.lastCall?.[0].state.trusted.evidence;
    };
    expect(await review()).toMatchObject({ toolSuccesses: 3, verificationPassed: null });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verified-report-"));
    temporaryDirectories.push(dir);
    executor.workspace.path = dir;
    executor.task.successCriteria = { type: "file_exists", filePaths: ["report.md"] };
    expect(await review()).toMatchObject({ toolSuccesses: 3, verificationPassed: false });
    fs.writeFileSync(path.join(dir, "report.md"), "# Report");
    expect(await review()).toMatchObject({ toolSuccesses: 3, verificationPassed: true });
    expect(executor.toolRegistry.executeTool).not.toHaveBeenCalled();
    delete executor.task.successCriteria;
    await executor.runStepExternalVerification({ type: "file_exists", filePaths: ["report.md"] });
    expect(await review()).toMatchObject({ verificationPassed: true });
  });

  it("uses the last exit status of the exact requested shell check and invalidates it on edits", () => {
    const { executor } = harness();
    const command = 'node check-report.js "my  report.md"';
    executor.task.successCriteria = { type: "shell_command", command };
    const run = (requested: string, exitCode: number) =>
      executor.recordToolVerificationOutcome(
        "run_command",
        { command: requested },
        { success: true, exitCode },
        true,
        "follow_up",
      );
    run(command.replace("my  report", "my report"), 0);
    expect(executor.getJevVerificationResult()).toBeUndefined();
    run(command, 2);
    expect(executor.getJevVerificationResult()).toBe(false);
    run(command, 0);
    expect(executor.getJevVerificationResult()).toBe(true);
    executor.recordToolVerificationOutcome(
      "write_file",
      { path: "report.md" },
      { success: true },
      true,
      "step",
    );
    expect(executor.getJevVerificationResult()).toBeUndefined();
  });

  it("distinguishes a failed visual check from an unverified artifact", () => {
    const { executor } = harness();
    expect(executor.getJevVerificationResult()).toBeUndefined();
    executor.recordQAExecution("qa_run", { success: false });
    expect(executor.getJevVerificationResult()).toBe(false);
    executor.recordQAExecution("qa_run", { success: true });
    expect(executor.getJevVerificationResult()).toBe(true);
  });

  it("keeps running background tests and outdated test results unverified", () => {
    const { executor } = harness();
    const input = { command: "npm test" };
    executor.recordCommandExecution("run_command", input, {
      success: true,
      background: true,
      running: true,
    });
    expect(executor.getJevVerificationResult()).toBeUndefined();
    executor.recordCommandExecution("run_command", input, { success: false, exitCode: 1 });
    expect(executor.getJevVerificationResult()).toBe(false);
    executor.invalidateTestRunAfterMutation("edit_file", "src/index.js");
    expect(executor.getJevVerificationResult()).toBeUndefined();
  });

  it.each([
    [1, true],
    [2, false],
  ] as const)("distinguishes absent text from a grep error (%s)", async (exitCode, passed) => {
    const run = harness({
      success: false,
      exitCode,
      stdout: "",
      stderr: passed ? "" : "file unavailable",
    });
    await run.verify({ type: "grep_absent", grepPattern: "draft", grepTarget: "report.md" });
    expect(run.executor.getJevVerificationResult()).toBe(passed);
  });

  it("keeps the complete successful command through the runtime recorder", async () => {
    const run = harness();
    const command = "npm run test:upgrade -- --database fixtures/older-schema.db";
    expect(await run.verify({ type: "shell_command", command })).toMatchObject({ success: true });
    expect(run.receipt()?.checks).toEqual([
      {
        kind: "shell_command",
        detail: `Verification passed: ${command}`,
        capturedAt: expect.any(Number),
      },
    ]);
  });

  it("omits an overlong command instead of retaining a truncated target", async () => {
    const run = harness();
    const command = `npm run test -- ${"fixture-".repeat(180)}last-target`;
    expect(await run.verify({ type: "shell_command", command })).toMatchObject({ success: true });
    expect(run.entries[0].detail).toBe(`Verification passed: ${command}`);
    expect(run.entries[0].detail.length).toBeGreaterThan(1_200);
    expect(run.receipt()).toBeUndefined();
  });

  it("does not trust a zero exit code when command execution reports failure", async () => {
    const run = harness({ success: false, exitCode: 0, stdout: "", stderr: "execution failed" });
    expect(await run.verify({ type: "shell_command", command: "npm test" })).toMatchObject({
      success: false,
    });
    expect(run.receipt()).toBeUndefined();
  });

  it("keeps a complete HTTP target past the old display cap", async () => {
    const run = harness({ success: true, exitCode: 0, stdout: "200", stderr: "" });
    const httpUrl = `https://example.test/${"checked-path/".repeat(25)}health`;
    expect(await run.verify({ type: "http_head", httpUrl })).toMatchObject({ success: true });
    expect(run.receipt()?.checks[0].detail).toBe(`HTTP 200 for ${httpUrl}`);
  });

  it("omits an overlong HTTP target instead of retaining a partial URL", async () => {
    const run = harness({ success: true, exitCode: 0, stdout: "200", stderr: "" });
    const httpUrl = `https://example.test/${"checked-path/".repeat(110)}health`;
    expect(await run.verify({ type: "http_head", httpUrl })).toMatchObject({ success: true });
    expect(run.entries[0].detail).toBe(`HTTP 200 for ${httpUrl}`);
    expect(run.receipt()).toBeUndefined();
  });

  it.each([
    { success: false, exitCode: 22, stdout: "200", stderr: "curl failed" },
    { success: true, exitCode: 22, stdout: "200", stderr: "curl failed" },
    { success: false, exitCode: 0, stdout: "200", stderr: "execution failed" },
  ])(
    "does not treat a status printed by unsuccessful HTTP execution as proof: %j",
    async (result) => {
      const run = harness(result);
      expect(
        await run.verify({ type: "http_head", httpUrl: "https://example.test/health" }),
      ).toMatchObject({ success: false });
      expect(run.entries[0].ok).toBe(false);
      expect(run.receipt()).toBeUndefined();
    },
  );

  it("does not produce an existence receipt when no paths were checked", async () => {
    const run = harness();
    await run.verify({ type: "file_exists", filePaths: [] });
    expect(run.entries.every((entry) => entry.kind !== "file_exists")).toBe(true);
    expect(run.receipt()).toBeUndefined();
  });

  it("retains the explicit checked paths for successful existence checks", async () => {
    const run = harness();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-verification-evidence-"));
    temporaryDirectories.push(directory);
    run.executor.workspace.path = directory;
    fs.writeFileSync(path.join(directory, "report.md"), "A report");
    expect(await run.verify({ type: "file_exists", filePaths: ["report.md"] })).toMatchObject({
      success: true,
    });
    expect(run.receipt()?.checks[0]).toMatchObject({
      kind: "file_exists",
      detail: 'All required files exist (existence only): "report.md"',
    });
  });

  it("preserves a failed artifact check when an unrelated test command passed", async () => {
    const run = harness();
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-missing-artifact-"));
    temporaryDirectories.push(directory);
    run.executor.workspace.path = directory;
    await run.verify({ type: "file_exists", filePaths: ["report.md"] });
    run.executor.recordCommandExecution(
      "run_command",
      { command: "npm test" },
      { success: true, exitCode: 0 },
    );
    expect(run.executor.getJevVerificationResult()).toBe(false);
  });
});
