import { describe, expect, it } from "vitest";
import type { PlanStep, Task, Workspace } from "../../../shared/types";
import { TaskExecutor } from "../executor";
import {
  handedOverOutputs,
  outputsStillOwed,
  startedSessionId,
  withoutHandedOverWork,
} from "../executor-child-sessions";
import type { CompletionContract } from "../executor-helpers";
import { TurnOutputEvidence } from "../runtime/turn-output-evidence";

const step = (id: string, extra: Partial<PlanStep> = {}): PlanStep => ({
  id,
  description: id,
  status: "completed",
  ...extra,
});

it("reads the session id only from a call that started one", () => {
  const result = { success: true, started: true, session_id: "s-1" };
  expect(startedSessionId("start_session", result)).toBe("s-1");
  expect(startedSessionId("spawn_agent", result)).toBeUndefined();
  expect(startedSessionId("start_session", { ...result, started: false })).toBeUndefined();
  expect(startedSessionId("start_session", null)).toBeUndefined();
});

it("drops the task's own evidence only when one of its steps started a session", () => {
  const contract: CompletionContract = {
    requiresExecutionEvidence: true,
    requiresDirectAnswer: true,
    requiresDecisionSignal: false,
    allowsOperationalStatus: false,
    requiresArtifactEvidence: true,
    requiredArtifactExtensions: [".md"],
    requiresVerificationEvidence: true,
    artifactKind: "file",
    requiredSuccessfulTools: ["write_file"],
  };
  const request = "Open a new session and write the table to venues.md.";
  expect(withoutHandedOverWork(contract, undefined, request)).toBe(contract);
  expect(withoutHandedOverWork(contract, { steps: [step("1")] }, request)).toBe(contract);
  const started = step("2", { startedSessionId: "s-1", handedOverOutputs: ["venues.md", ".md"] });
  const plan = { steps: [step("1"), started] };
  // A file for this task and one for the new session: only the first is still owed.
  expect(withoutHandedOverWork(contract, plan, `Create report.md here. ${request}`)).toMatchObject({
    requiresArtifactEvidence: true,
    requiredArtifactExtensions: [".md"],
  });
  expect(withoutHandedOverWork(contract, plan, request)).toMatchObject({
    requiresDirectAnswer: true,
    requiresArtifactEvidence: false,
    requiredArtifactExtensions: [],
    requiresVerificationEvidence: false,
    requiredSuccessfulTools: [],
  });
});

it("does not miss a file that the new session was asked to save", () => {
  const workspace = { id: "w-1", path: "/tmp/none" } as Workspace;
  const outputs = new TurnOutputEvidence(workspace, "Create report.docx with the results.");
  expect(outputs.missing()).toEqual(["report.docx"]);
  outputs.handOver(handedOverOutputs({ title: "Venues", task: "Check the venues" }));
  expect(outputs.missing()).toEqual(["report.docx"]);
  outputs.handOver(handedOverOutputs({ title: "Report", task: "Write docs/Report.docx" }));
  expect(outputs.missing()).toEqual([]);
});

it("splits the requested files between this task and the new session", () => {
  const requested = {
    paths: ["report.docx", "venues.docx", "a.txt", "b.txt"],
    extensions: [".docx", ".txt", ".pdf"],
    alternatives: [["a.txt", "b.txt"]],
  };
  const handed = handedOverOutputs({ title: "Venues", task: "Save venues.docx, a.txt and a PDF." });
  expect(outputsStillOwed(requested, handed)).toEqual({
    paths: ["report.docx"],
    extensions: [".docx"],
    alternatives: [],
  });
  expect(outputsStillOwed(requested, [])).toEqual(requested);
});

describe("the person's own words for a turn", () => {
  const request = (task: Partial<Task>, lastUserTypedText?: string): string => {
    const executor = Object.create(TaskExecutor.prototype);
    executor.task = { id: "t-1", title: "T", prompt: "Open a new session", ...task };
    executor.captureUserAuthoredTaskText();
    executor.lastUserTypedText = lastUserTypedText;
    return executor.currentPersonRequest();
  };

  it("are what was typed or said", () => {
    expect(request({ promptProvenance: "user_typed" })).toContain("Open a new session");
    expect(request({ promptProvenance: "user_spoken" })).toContain("Open a new session");
    expect(request({ promptProvenance: "user_typed" }, "And one more")).toBe("And one more");
  });

  it("are empty when something else started the turn", () => {
    expect(request({})).toBe("");
    // An automated follow-up must not revive the first request.
    expect(request({ promptProvenance: "user_typed" }, "")).toBe("");
    expect(request({ promptProvenance: "user_spoken" }, "")).toBe("");
  });
});
