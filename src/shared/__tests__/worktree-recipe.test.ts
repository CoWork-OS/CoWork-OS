import { describe, expect, it } from "vitest";
import {
  normalizeRecipe,
  normalizeRecipeCommand,
  normalizeRecipeCopyFiles,
  normalizeRecipePath,
  worktreeSetupPromptNote,
} from "../worktree-recipe";

describe("worktree setup recipe", () => {
  it("accepts relative paths inside the repository only", () => {
    expect(normalizeRecipePath(".env")).toBe(".env");
    expect(normalizeRecipePath("./apps\\web/.env.local")).toBe("apps/web/.env.local");
    for (const bad of [
      "/etc/passwd",
      "C:/x",
      "../secret",
      "a/../../b",
      "a//b",
      ".git/config",
      "sub/.git/hooks/pre-commit",
      ".cowork/policy/tools.monty",
      ".cowork-worktrees/x/.env",
      "dir/",
      "",
      42,
    ]) {
      expect(normalizeRecipePath(bad)).toBeNull();
    }
  });

  it("cleans the copy list and the command", () => {
    expect(normalizeRecipeCopyFiles(".env\n.env\n../x, apps/.env")).toEqual([".env", "apps/.env"]);
    expect(normalizeRecipeCopyFiles(Array.from({ length: 40 }, (_, i) => `f${i}`))).toHaveLength(
      20,
    );
    const bell = String.fromCharCode(7);
    expect(normalizeRecipeCommand(`npm   install${bell}\n&& npm run build`)).toBe(
      "npm install && npm run build",
    );
    expect(normalizeRecipe({ copyFiles: ["../x"], setupCommand: "  " })).toBeNull();
  });

  it("tells the agent to run the command first, through run_command", () => {
    expect(worktreeSetupPromptNote("npm install")).toContain("run_command: `npm install`");
    expect(worktreeSetupPromptNote("")).toBe("");
  });
});
