import { describe, expect, it } from "vitest";
import {
  promptIsMultiFileWebAppCreation,
  promptRequestsCanvasArtifactOutput,
} from "../executor-completion-utils";

describe('"interface" in a prompt', () => {
  const codeInterface =
    "Implement the provided `BaseTerminal` interface. It provides a simple python interface to " +
    "send keys to a headless terminal. Call your implementation HeadlessTerminal(BaseTerminal) " +
    "and put it in a file called /app/headless_terminal.py.";

  it("is not a web app when it is a code interface", () => {
    expect(promptIsMultiFileWebAppCreation(codeInterface)).toBe(false);
    expect(promptRequestsCanvasArtifactOutput("Task", codeInterface)).toBe(false);
  });

  it("is still a web app when the user asks for a user interface", () => {
    expect(promptIsMultiFileWebAppCreation("Build a user interface for the order queue")).toBe(
      true,
    );
  });

  it("is still a web app for the usual wording", () => {
    expect(promptIsMultiFileWebAppCreation("Create a React app that shows the orders")).toBe(true);
    expect(promptIsMultiFileWebAppCreation("Build a dashboard for sales")).toBe(true);
  });
});
