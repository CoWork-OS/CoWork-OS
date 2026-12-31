import { describe, expect, it, vi } from "vitest";
import { submitBuildCompare, submitBuildTask } from "../BuildPanel";
import { GUEST_BUILD_INSTRUCTIONS } from "../build-task";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../../shared/claude-code-runtime";
import { buildWorkspaceRequest } from "../../../../shared/build-task";

const COMMIT = "c".repeat(40);

it("starts a guest build with guest verification and the selected transfer manifest", async () => {
  const onStart = vi.fn().mockResolvedValue(true);
  const options = {
    executionEnvironment: {
      backend: "cua" as const,
      lifetime: "task" as const,
      inputPaths: [],
      outputPaths: ["index.html"],
    },
  };
  await submitBuildTask(onStart, "Create a board", [], options);
  expect(onStart).toHaveBeenCalledWith(
    `Create a board\n\n${GUEST_BUILD_INSTRUCTIONS}`,
    [],
    options,
  );
});

describe("Build Compare", () => {
  it("rejects a branch that moved after the preview before admitting either variant", async () => {
    const onStart = vi.fn();
    await expect(
      submitBuildCompare(onStart, "Build an app", [], {
        workspaceId: "ws-1",
        count: 2,
        check: "npm test",
        expectedCommit: COMMIT,
        resolveBaseCommit: async () => ({ commit: "b".repeat(40) }),
        newGroupId: () => "group-stale",
      }),
    ).rejects.toThrow("starting commit changed");
    expect(onStart).not.toHaveBeenCalled();
  });
  it("starts every variant from one commit with the same check", async () => {
    const onStart = vi.fn().mockResolvedValue(true);
    const resolveBaseCommit = vi.fn().mockResolvedValue({ commit: COMMIT });

    await expect(
      submitBuildCompare(onStart, "Build a status board", [], {
        workspaceId: "ws-1",
        branch: "main",
        count: 3,
        check: "  npm test ",
        accessProfileId: "ask_for_approval" as Any,
        resolveBaseCommit,
        newGroupId: () => "group-0001",
      }),
    ).resolves.toBe(true);

    expect(resolveBaseCommit).toHaveBeenCalledOnce();
    expect(resolveBaseCommit).toHaveBeenCalledWith({ workspaceId: "ws-1", branch: "main" });
    expect(onStart).toHaveBeenCalledTimes(3);
    expect(onStart.mock.calls.map((call) => call[2])).toEqual(
      [1, 2, 3].map((variant) => ({
        accessProfileId: "ask_for_approval",
        worktreeMode: "worktree",
        worktreeBaseBranch: "main",
        worktreeBaseCommit: COMMIT,
        compareGroupId: "group-0001",
        compareVariant: variant,
        compareCheckCommand: "npm test",
      })),
    );
    // Every variant gets the same request.
    expect(new Set(onStart.mock.calls.map((call) => call[0])).size).toBe(1);
  });

  it("keeps the draft and reports a partial launch if a later variant cannot start", async () => {
    const onStart = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const onPartial = vi.fn();
    await expect(
      submitBuildCompare(onStart, "Build it", [], {
        workspaceId: "ws-1",
        count: 3,
        check: "",
        resolveBaseCommit: async () => ({ commit: COMMIT }),
        newGroupId: () => "group-0002",
        onPartial,
      }),
    ).resolves.toBe(false);
    expect(onPartial).toHaveBeenCalledWith(1, undefined);
    expect(onStart).toHaveBeenCalledTimes(2);
    expect(onStart.mock.calls[0][2]).not.toHaveProperty("compareCheckCommand");
    expect(onStart.mock.calls[0][2]).not.toHaveProperty("worktreeBaseBranch");
  });

  it("starts a program comparison with one shared brief, one pinned check and separate sources", async () => {
    const options = {
      workspaceId: "ws-1",
      count: 2,
      check: "node --version",
      accessProfileId: "ask_for_approval" as const,
      resolveBaseCommit: vi.fn(async () => ({ commit: COMMIT })),
      newGroupId: () => "group-0003",
      routes: [
        { externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG },
        { modelKey: "test", providerType: "ollama" as const, modelPinned: true },
      ],
    };
    const onStart = vi.fn().mockResolvedValue(true);
    await expect(submitBuildCompare(onStart, "Build an app", [], options)).resolves.toBe(true);
    expect(options.resolveBaseCommit).toHaveBeenCalledOnce();
    expect(onStart.mock.calls[0][0]).toBe(onStart.mock.calls[1][0]);
    expect(onStart.mock.calls[0][0]).not.toContain("preview_web_page");
    expect(buildWorkspaceRequest(onStart.mock.calls[0][0])).toBe("Build an app");
    for (const [i, call] of onStart.mock.calls.entries()) {
      expect(call[2]).toMatchObject({
        route: options.routes[i],
        compareVariant: i + 1,
        compareGroupId: "group-0003",
        accessProfileId: "ask_for_approval",
        compareCheckCommand: "node --version",
        openAfterCreate: i === 1,
        worktreeBaseCommit: COMMIT,
        worktreeMode: "worktree",
      });
    }
    onStart.mockClear();
    for (const invalid of [{ count: 3 }, { check: "" }, { routes: options.routes.slice(0, 1) }]) {
      await expect(
        submitBuildCompare(onStart, "Build it", [], { ...options, ...invalid }),
      ).rejects.toThrow();
    }
    expect(onStart).not.toHaveBeenCalled();
    const partial = vi.fn();
    onStart
      .mockImplementationOnce((_prompt, _files, config) => {
        config.onCreated("first");
        return true;
      })
      .mockRejectedValueOnce(new Error("Program no longer available"));
    await expect(
      submitBuildCompare(onStart, "Build it", [], { ...options, onPartial: partial }),
    ).resolves.toBe(false);
    expect(partial).toHaveBeenCalledWith(1, "first");
  });
});
