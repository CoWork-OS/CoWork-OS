/**
 * A read-only check (final check, researcher, sweep) cannot write files. The file types named in
 * its wrapper, its guidance or the request it quotes are not output it owes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, Task } from "../../../shared/types";
import { TaskExecutor } from "../executor";
import { createVerificationRuntime } from "../runtime/VerificationRuntime";
import {
  buildWorkerRolePrompt,
  resolveWorkerRoleAgentConfig,
} from "../runtime/worker-role-registry";

const IMAGE_REQUEST =
  "Bir vadinin üzerinde kuzey ışıkları sahnesi hazırla. İki renk seçeneğini karşılaştır ve daha iyisini seç.";
const DECK_REQUEST = "Create a five-slide PowerPoint presentation about our launch plan.";
const MATCHING_FILES_REQUEST =
  "Write the launch report as a DOCX file and a matching PDF file, and generate a cover picture.";

let workspacePath: string;

beforeEach(() => {
  workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-read-only-types-"));
});

afterEach(() => {
  fs.rmSync(workspacePath, { recursive: true, force: true });
});

/** The prompt the final check really gets, with its role text, quotes and tool guidance. */
async function finalCheckPrompt(request: string, parentSummary: string): Promise<string> {
  let prompt = "";
  await createVerificationRuntime({
    runReadOnlyChildTaskAndWait: async (params) => {
      prompt = params.prompt;
      return { childTaskId: "check", status: "completed", summary: "VERDICT: PASS\nChecked." };
    },
  }).run({
    parentTask: { id: "parent", title: "Task", prompt: request, workspaceId: "w1" } as Task,
    parentSummary,
    explicit: true,
  });
  return prompt;
}

function createExecutor(prompt: string, agentConfig?: AgentConfig) {
  const executor = Object.create(TaskExecutor.prototype) as Any;
  executor.task = {
    id: "t1",
    title: "Verify: Task",
    prompt,
    rawPrompt: prompt,
    createdAt: Date.now(),
    agentConfig,
  };
  executor.workspace = {
    id: "w1",
    path: workspacePath,
    permissions: { read: true, write: true, delete: true, network: true, shell: true },
  };
  executor.isRegistryToolAvailable = () => true;
  executor.canReadWorkspacePath = () => true;
  executor.emitEvent = vi.fn();
  executor.toolRegistry = { executeTool: vi.fn(async () => []), getTools: () => [] };
  return executor;
}

const verifierConfig = () => resolveWorkerRoleAgentConfig("verifier", {});

function checkStep(description: string): Any {
  return { id: "1", description, kind: "verification", outputs: [], status: "pending" };
}

function requiredTypes(executor: Any, step: Any): string[] {
  executor.plan = { description: "Plan", steps: [step] };
  return executor.getRequiredArtifactExtensionsForStep(
    executor.resolveStepExecutionContract(step),
    step,
  );
}

describe("file types and a read-only check", () => {
  it("does not read the final check's tool guidance as a request for a presentation", async () => {
    const prompt = await finalCheckPrompt(IMAGE_REQUEST, "İki kare hazır: `a.png` ve `b.png`.");
    fs.writeFileSync(path.join(workspacePath, "a.png"), "a");
    fs.writeFileSync(path.join(workspacePath, "b.png"), "b");
    const step = checkStep(
      "Verify: Compare a.png and b.png visually, checking their resolution and distinct palettes.",
    );

    const executor = createExecutor(prompt, verifierConfig());
    expect(requiredTypes(executor, step)).toEqual([]);
    expect(executor.resolveStepExecutionContract(step).requiredExtensions).not.toContain(".pptx");
    const { steps } = executor.ensureRequiredPlanSteps({ description: "Plan", steps: [step] });
    expect(
      steps.filter((entry: Any) => entry.requiredTools?.length || entry.outputs?.length),
    ).toEqual([]);
  });

  it.each(["verifier", "researcher"] as const)(
    "does not give a %s the files the quoted request asks for",
    (role) => {
      for (const request of [DECK_REQUEST, MATCHING_FILES_REQUEST]) {
        const executor = createExecutor(
          buildWorkerRolePrompt(role, { taskTitle: "Task", taskPrompt: request }),
          resolveWorkerRoleAgentConfig(role, {}),
        );
        for (const description of [
          "Verify: check that the reply answers every point of the request in the document.",
          "Verify the slide deck outline for wrong figures.",
        ]) {
          expect(requiredTypes(executor, checkStep(description))).toEqual([]);
        }
        const contract = executor.resolveStepExecutionContract({
          id: "2",
          description: "Draft a findings list for each slide of the presentation.",
          status: "pending",
        });
        expect(contract.requiresMutation).toBe(false);
        expect([...contract.requiredTools]).not.toContain("create_presentation");
        expect(contract.artifactKind).not.toBe("presentation");
      }
    },
  );

  it("does not tell a read-only check to write the files it checks", async () => {
    const prompt = await finalCheckPrompt(MATCHING_FILES_REQUEST, "Saved report.docx.");
    const check = createExecutor(prompt, verifierConfig());
    check.shouldOfferAnswerSurfaces = () => false;
    expect(check.buildCompletionGuidancePrompt()).not.toContain("This task requests output in");
    expect(check.buildCompletionGuidancePrompt()).toContain("Do NOT create, modify");
    expect((await check.analyzeTask()).additionalContext).toBeUndefined();

    const normal = createExecutor(MATCHING_FILES_REQUEST);
    normal.shouldOfferAnswerSurfaces = () => false;
    expect(normal.buildCompletionGuidancePrompt()).toContain("This task requests output in");
    expect((await normal.analyzeTask()).additionalContext).toBeTruthy();
  });

  it("does not ask a read-only check for a newly made picture", () => {
    const step = checkStep("Verify the image file a.png shows the requested scene.");
    expect(
      createExecutor(IMAGE_REQUEST, verifierConfig()).resolveVerificationModeForStep(step),
    ).toBe("artifact_file");
    expect(createExecutor(IMAGE_REQUEST).resolveVerificationModeForStep(step)).toBe("image_file");

    const drawing = "Draw a poster of a lighthouse at night.";
    expect(createExecutor(drawing, verifierConfig()).isTerminalImageGenerationTask()).toBe(false);
    expect(createExecutor(drawing).isTerminalImageGenerationTask()).toBe(true);
  });

  it("still holds a normal task to the presentation it was asked for", () => {
    const executor = createExecutor(DECK_REQUEST);
    const step = checkStep("Verify: check that the deliverable is complete.");
    expect(requiredTypes(executor, step)).toEqual([".pptx"]);
    const steps = executor.ensureRequiredPlanSteps({ description: "Plan", steps: [step] }).steps;
    expect(steps.some((entry: Any) => entry.requiredTools?.includes("create_presentation"))).toBe(
      true,
    );
  });
});
