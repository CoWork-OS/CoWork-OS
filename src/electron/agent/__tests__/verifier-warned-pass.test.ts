import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import {
  hasUnseenPicture,
  isWarnedPass,
  listCheckWarnings,
  type WarnedCheck,
} from "../verifier-warned-pass";

const event = (type: string, payload: Record<string, unknown>) =>
  ({ id: type, taskId: "check", timestamp: 1, type, payload }) as unknown as TaskEvent;
const look = (id: string, path: string, pages?: string) =>
  event("tool_call", { tool: "analyze_image", toolUseId: id, input: { path, pages } });
const shown = (id: string, success = true) =>
  event("tool_result", { tool: "analyze_image", toolUseId: id, result: { success } });
const refused = (id?: string) =>
  event("tool_error", { tool: "analyze_image", toolUseId: id, error: "Not allowed" });

const check = (changes: Partial<WarnedCheck> = {}): WarnedCheck => ({
  workerRole: "verifier",
  answer: "VERDICT: PASS\nBoth frames show the rain as asked. I could not see any problems.",
  steps: [
    { status: "completed", checkFindings: "Minor issue: The sky is slightly dark." },
    { status: "completed" },
  ],
  hasRefusedCheck: false,
  events: [look("1", "a.png"), shown("1"), look("2", "b.png"), shown("2")],
  ...changes,
});

describe("a verifier's pass with a non-blocking warning", () => {
  it("stands when everything was checked", () => {
    expect(isWarnedPass(check())).toBe(true);
    expect(listCheckWarnings(check().steps)).toEqual(["The sky is slightly dark."]);
  });

  it.each<[string, Partial<WarnedCheck>]>([
    ["another role", { workerRole: "implementer" }],
    ["a FAIL verdict", { answer: "VERDICT: FAIL\nFrame 2 is dry." }],
    ["a PARTIAL verdict", { answer: "VERDICT: PARTIAL\nOnly frame 1 was there." }],
    ["no verdict", { answer: "Both frames look right." }],
    ["two different verdicts", { answer: "VERDICT: PASS\nFine.\nVERDICT: FAIL\nNot fine." }],
    ["no steps", { steps: [] }],
    ["a failed step", { steps: [{ status: "completed" }, { status: "failed" }] }],
    ["a step that never ran", { steps: [{ status: "completed" }, { status: "pending" }] }],
    ["a skipped step", { steps: [{ status: "completed" }, { status: "skipped" }] }],
    ["a check the runtime refused", { hasRefusedCheck: true }],
    ["a picture that was not shown", { events: [look("1", "a.png"), shown("1", false)] }],
    [
      "a warning that a frame was not seen",
      {
        steps: [{ status: "completed", checkFindings: "Minor issue: I couldn't open frame 2." }],
      },
    ],
    ["an answer that names an unseen frame", { answer: "VERDICT: PASS\nFrame 2 was not viewed." }],
    ["any of the frames unseen", { answer: "VERDICT: PASS\nI can't open any of the frames." }],
  ])("does not stand with %s", (_name, changes) => {
    expect(isWarnedPass(check(changes))).toBe(false);
  });
});

describe("pictures the verifier was not shown", () => {
  it.each<[string, TaskEvent[], boolean]>([
    ["none asked for", [], false],
    ["refused consent", [look("1", "a.png"), refused("1")], true],
    ["refused before the call was recorded", [refused()], true],
    ["one of two missing", [look("1", "a.png"), shown("1"), look("2", "b.png")], true],
    [
      "a retry with the full path",
      [look("1", "a.png"), shown("1", false), look("2", "frames/a.png"), shown("2")],
      false,
    ],
    [
      "a file of the same name elsewhere",
      [look("1", "x/a.png"), shown("1", false), look("2", "y/a.png"), shown("2")],
      true,
    ],
    [
      "other pages of the same file",
      [look("1", "a.pdf", "4"), refused("1"), look("2", "a.pdf", "1"), shown("2")],
      true,
    ],
    ["another tool's failure", [event("tool_error", { tool: "read_file" })], false],
  ])("%s", (_name, events, unseen) => {
    expect(hasUnseenPicture(events)).toBe(unseen);
  });
});
