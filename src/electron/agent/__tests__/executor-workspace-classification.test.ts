import { describe, it, expect } from "vitest";
import { TaskExecutor } from "../executor";
import { BUILD_INSTRUCTIONS, GUEST_BUILD_INSTRUCTIONS } from "../../../shared/build-task";

describe("TaskExecutor workspace preflight classification", () => {
  const classify = (prompt: string, build = false) =>
    (TaskExecutor as Any).prototype.classifyWorkspaceNeed.call(
      build ? { task: { agentConfig: { taskOrigin: "build" } } } : {},
      prompt,
    ) as "none" | "new_ok" | "ambiguous" | "needs_existing";

  it.each([BUILD_INSTRUCTIONS, GUEST_BUILD_INSTRUCTIONS])(
    "keeps Build preview directions out of the user's project intent",
    (directions) => {
      const prompt = `Create a new project from scratch\n\n${directions}`;
      expect(classify(prompt, true)).toBe("new_ok");
      expect(classify(`Make a tracker\n\n${directions}`, true)).toBe("none");
      expect(classify(`Fix the app in src/app.ts\n\n${directions}`, true)).toBe("needs_existing");
      expect(classify(prompt, false)).toBe("needs_existing");
      expect(classify(`${prompt}\nFix src/app.ts`, true)).toBe("needs_existing");
    },
  );

  it('does not treat new markdown file creation as "needs_existing"', () => {
    expect(classify("Create a NEW markdown file named notes.md in this folder")).toBe("new_ok");
  });

  it("still detects existing project work when prompt includes repo + update", () => {
    expect(classify("Update README.md in this repo")).toBe("needs_existing");
  });

  it("detects existing code work when prompt includes a code file path", () => {
    expect(classify("Fix a bug in src/app.ts")).toBe("needs_existing");
  });

  it("reads only the typed words, not the attached files listed after them", () => {
    const prompt = [
      "Summarize the attached files",
      "",
      "Attached files (relative to workspace):",
      "- sales_q3.csv (.cowork/uploads/1/sales_q3.csv)",
      "",
      "- config.json (.cowork/uploads/1/config.json)",
      "  Extracted content:",
      "  [[ATTACHMENT_EXTRACTED_CONTENT_START]]",
      '    { "src/app.ts": "fix the bug in this repo" }',
      "  [[ATTACHMENT_EXTRACTED_CONTENT_END]]",
    ].join("\n");
    expect(classify(prompt)).toBe("none");
    expect(
      classify(prompt.replace("Summarize the attached files", "Fix a bug in src/app.ts")),
    ).toBe("needs_existing");
  });
});

describe("TaskExecutor intent detection", () => {
  const capabilityIntent = (prompt: string) =>
    (TaskExecutor as Any).prototype.isCapabilityUpgradeIntent.call({}, prompt) as boolean;

  const internalAppIntent = (prompt: string) =>
    (TaskExecutor as Any).prototype.isInternalAppOrToolChangeIntent.call({}, prompt) as boolean;

  it("detects browser preference shifts as capability upgrade requests", () => {
    expect(capabilityIntent("open the browser on brave browser instead of chrome")).toBe(true);
  });

  it("detects explicit browser channel change requests", () => {
    expect(capabilityIntent("set browser_channel to brave for browser_navigate")).toBe(true);
  });

  it("detects internal app/tool implementation intent", () => {
    expect(internalAppIntent("change the app code to add logging for agent tools")).toBe(true);
  });

  it("does not mark unrelated text as internal app/tool implementation intent", () => {
    expect(internalAppIntent("Please summarize this article")).toBe(false);
  });

  it("does not treat neutral browser comparisons as capability requests", () => {
    expect(capabilityIntent("Compare Brave vs Chrome browser performance")).toBe(false);
  });

  it("does not misclassify generic project tooling requests as internal app/tool intent", () => {
    expect(internalAppIntent("Update tooling in the project and run tests")).toBe(false);
  });
});
