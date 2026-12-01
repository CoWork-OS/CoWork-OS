import { describe, expect, it } from "vitest";
import { ContentBuilder } from "../ContentBuilder";

const params = {
  baseInstructionPrompt: "Complete the task with the available tools.",
  inputPolicyPrompt: "Ask the user only when required.",
  workspaceContextPrompt: "Workspace: /tmp/workspace",
  modeDomainContractPrompt: "EXECUTION MODE: execute\nTASK DOMAIN: code",
  executionMode: "execute" as const,
  taskDomain: "code" as const,
  worktreeBranch: "cowork/fix-login",
  totalBudgetTokens: 16_000,
};

describe("worktree setup command in the prompt", () => {
  it("tells the agent to run the workspace's setup command first, with run_command", async () => {
    const built = await ContentBuilder.buildExecutionPrompt({
      ...params,
      worktreeSetupCommand: "npm install",
    });
    expect(built.prompt).toContain("GIT WORKTREE CONTEXT");
    expect(built.prompt).toContain("run its setup command once with run_command: `npm install`");
  });

  it("says nothing about setup without a command or outside a worktree", async () => {
    expect((await ContentBuilder.buildExecutionPrompt(params)).prompt).not.toContain("Setup:");
    const local = await ContentBuilder.buildExecutionPrompt({
      ...params,
      worktreeBranch: undefined,
      worktreeSetupCommand: "npm install",
    });
    expect(local.prompt).not.toContain("npm install");
  });
});
