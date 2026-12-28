import { describe, expect, it } from "vitest";
import { taskFilePath, taskFilePrefix } from "../task-file-path";

describe("file actions and previews for isolated tasks", () => {
  const workspace = "/var/tmp/project";
  const prefix = taskFilePrefix(workspace, {
    worktreeStatus: "active",
    worktreePath: "/private/var/tmp/project/.cowork-worktrees/12345678",
  });
  const expected = ".cowork-worktrees/12345678/src/app.ts";
  it("uses one registered-workspace path for task relative, absolute and qualified outputs", () => {
    expect(prefix).toBe(".cowork-worktrees/12345678/");
    for (const file of [
      "src/app.ts",
      "./src/app.ts",
      expected,
      workspace + "/" + expected,
      "/private" + workspace + "/" + expected,
    ]) {
      expect(taskFilePath(prefix, workspace, file)).toBe(expected);
    }
    const windows = taskFilePrefix("C:\\repo", {
      worktreeStatus: "active",
      worktreePath: "C:\\repo\\.cowork-worktrees\\12345678",
    });
    expect(taskFilePath(windows, "C:\\repo", "src\\app.ts")).toBe(expected);
  });

  it("never redirects a missing, inactive or different checkout to the base file", () => {
    expect(taskFilePrefix(workspace, { worktreeStatus: "active" })).toBeNull();
    expect(
      taskFilePrefix(workspace, {
        worktreeStatus: "cleaned",
        worktreePath: workspace + "/" + prefix,
      }),
    ).toBeNull();
    expect(taskFilePrefix(workspace, { agentConfig: { worktreeMode: "worktree" } })).toBeNull();
    expect(taskFilePath(null, workspace, "src/app.ts")).toBeNull();
    for (const file of ["../app.ts", ".cowork-worktrees/other/src/app.ts", "/other/src/app.ts"]) {
      expect(taskFilePath(prefix, workspace, file)).toBeNull();
    }
  });

  it("opens a merged task's files from the project folder", () => {
    const merged = taskFilePrefix(workspace, {
      worktreeStatus: "merged",
      worktreePath: "/private/var/tmp/project/.cowork-worktrees/12345678",
    });
    for (const file of ["src/app.ts", expected, workspace + "/" + expected]) {
      expect(taskFilePath(merged, workspace, file)).toBe("src/app.ts");
    }
    for (const file of ["../app.ts", ".cowork-worktrees/other/src/app.ts", "/other/src/app.ts"]) {
      expect(taskFilePath(merged, workspace, file)).toBeNull();
    }
  });

  it("preserves ordinary workspace file and library paths", () => {
    expect(taskFilePrefix(workspace, {})).toBe("");
    expect(taskFilePath("", workspace, "/path/to/attachment")).toBe("/path/to/attachment");
    expect(taskFilePath("", workspace, "src/app.ts")).toBe("src/app.ts");
  });
});
