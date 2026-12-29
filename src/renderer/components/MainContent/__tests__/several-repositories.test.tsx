import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  MergeReviewTask,
  WorktreeCandidate,
  WorktreeWorkspaceInfo,
} from "../../../../shared/types";
import { reviewRowId, reviewRowTask, sameStarts } from "../../../../shared/project-repositories";
import { checkoutSignal } from "../../BranchReview/CheckoutSignal";
import { changedRepositories } from "../../BranchReview/ChangesPane";
import { mergeConfirmation } from "../../BranchReview/merge-confirmation";
import { existingEditCount, LaunchLine, placeChoices } from "../LaunchLine";
import { launchRepositoryTask, previewProblem, type RepositoryPreview } from "../repository-launch";
import { startNote } from "../RepositoryLaunchControls";
import { suggestsWorktree } from "../SuggestedTaskOptionsPopover";
import { currentRepositoryBase } from "../useRepositoryPreview";

const api = { path: "shop-api", branch: "main", commit: "a".repeat(40), dirtyFiles: 0 };
const web = { path: "shop-web", branch: "main", commit: "b".repeat(40), dirtyFiles: 2 };
const info: WorktreeWorkspaceInfo = {
  workspaceId: "ws",
  available: true,
  branches: [],
  repositories: [api, web],
};
const starts = [api, web].map(({ dirtyFiles: _edits, ...start }) => start);
const preview: RepositoryPreview = {
  workspaceId: "ws",
  info,
  checkout: { mode: "worktree" },
  repositories: starts,
};

describe("starting a session in several repositories", () => {
  it("offers a new branch without a starting-branch menu, and no comparison", () => {
    const line = (props: Partial<Parameters<typeof LaunchLine>[0]>) =>
      renderToStaticMarkup(
        <LaunchLine
          folder={<button type="button">Shop</button>}
          workspaceId="ws"
          info={info}
          checkout={{ mode: "local" }}
          onMode={vi.fn()}
          onBranch={vi.fn()}
          {...props}
        />,
      );
    expect(line({})).toContain('aria-label="Where to work: main"');
    expect(line({})).toContain("2 existing edits");
    expect(line({ checkout: { mode: "worktree" } })).not.toContain("Starting branch");
    const mixed = { ...info, repositories: [api, { ...web, branch: "develop" }] };
    expect(line({ info: mixed })).not.toContain("Where to work: main");

    const choices = (repositories?: string[]) =>
      Object.fromEntries(
        placeChoices({ available: true, repositories }).map((choice) => [choice.value, choice]),
      );
    const several = choices(["shop-api", "shop-web"]);
    expect(several.worktree).toMatchObject({ detail: "One in shop-api and shop-web" });
    expect(several.worktree.disabled).toBeFalsy();
    expect(several.compare).toMatchObject({
      disabled: true,
      detail: "Works in one repository at a time",
    });
    expect(choices().compare.disabled).toBe(false);
  });

  it("leaves a suggested task in the folder until the person chooses a branch", () => {
    expect(suggestsWorktree(true, info)).toBe(false);
    expect(suggestsWorktree(true, { available: true })).toBe(true);
    expect(suggestsWorktree(false, { available: true })).toBe(false);
    expect(suggestsWorktree(true, null)).toBe(false);
  });

  it("doesn't call an unknown number of edits none", () => {
    expect(existingEditCount(info)).toBe(2);
    expect(
      existingEditCount({ ...info, repositories: [api, { ...web, dirtyFiles: undefined }] }),
    ).toBeUndefined();
  });

  it("says where it starts, what it leaves out and what happens to existing edits", () => {
    expect(startNote(starts, info)).toBe(
      "Starts a branch in shop-api and shop-web, from main. Your existing edits stay in the folder.",
    );
    expect(
      startNote([starts[0], { ...starts[1], branch: "develop" }], {
        ...info,
        repositories: [api],
        leftOut: [{ path: "docs", reason: "no commit yet" }],
      }),
    ).toBe(
      "Starts a branch in shop-api (from main) and shop-web (from develop). Left out: docs (no commit yet).",
    );
  });

  it("starts only at the commits that were shown", async () => {
    expect(previewProblem(preview)).toBeFalsy();
    expect(previewProblem({ ...preview, repositories: undefined })).toContain("Checking");
    expect(previewProblem({ ...preview, checkout: { mode: "compare" } })).toContain(
      "one repository at a time",
    );
    const state = { workspaceId: "ws", info, refreshKey: 0 };
    expect(currentRepositoryBase(state, 0, undefined)?.repositories).toEqual(info.repositories);

    const launch = async (found: typeof starts) => {
      const create = vi.fn(async () => true);
      const run = launchRepositoryTask({
        preview,
        title: "Add discounts",
        firstModel: { providerType: "openai", modelKey: "m" },
        catalog: {
          getLLMConfigStatus: async () => ({ providers: [{ type: "openai", configured: true }] }),
          getProviderModels: async () => [{ key: "m", displayName: "m", description: "" }],
        },
        create,
        resolveBase: async () => ({ repositories: found }),
        options: {},
        groupId: () => "group",
        isCurrent: () => true,
        onPartial: vi.fn(),
      });
      await run;
      return create;
    };
    const create = await launch(starts);
    expect(create).toHaveBeenCalledWith(
      "Add discounts",
      expect.objectContaining({
        agentConfig: expect.objectContaining({
          worktreeMode: "worktree",
          worktreeRepositories: starts,
        }),
      }),
    );
    await expect(launch([starts[0], { ...starts[1], commit: "c".repeat(40) }])).rejects.toThrow();
    await expect(launch([starts[0]])).rejects.toThrow();
    expect(sameStarts(undefined, undefined)).toBe(true);
  });
});

describe("reviewing a session in several repositories", () => {
  it("shows the repositories that changed, keeping the person's choice while it has changes", () => {
    const row = (repository: string, files: number) => ({ repository, files }) as Any;
    const both = [row("shop-api", 1), row("shop-web", 2)];
    expect(changedRepositories(both).shown?.repository).toBe("shop-api");
    expect(changedRepositories(both, "shop-web").shown?.repository).toBe("shop-web");
    const one = [row("shop-api", 0), row("shop-web", 2)];
    expect(changedRepositories(one, "shop-api")).toMatchObject({
      changed: [{ repository: "shop-web" }],
      shown: { repository: "shop-web" },
    });
    expect(changedRepositories([row("shop-api", 0)]).shown?.repository).toBe("shop-api");
    expect(changedRepositories(undefined)).toEqual({ changed: [], shown: undefined });
  });

  it("says a merge is blocked only when there is something to merge", () => {
    const signal = (state: string) =>
      checkoutSignal({
        success: true,
        snapshot: { state, pending: 0, targetBlock: "Edits" } as Any,
      });
    expect(signal("passed")?.text).toBe("Merge blocked");
    expect(signal("empty")).toBeUndefined();
  });

  it("names the repository in the merge question, and tells rows of one session apart", () => {
    const row = { taskId: "t", branch: "cowork/x" } as MergeReviewTask;
    const candidate = {
      head: "abcdef1234567890",
      target: "b".repeat(40),
      baseBranch: "main",
      kind: "patch",
      pending: [],
    } as unknown as WorktreeCandidate;
    expect(mergeConfirmation({ ...row, repository: "shop-api" }, candidate)).toContain(
      "local main branch of shop-api to cowork/x",
    );
    expect(mergeConfirmation({ ...row, repository: "shop-api" }, candidate)).not.toContain(
      "Release review",
    );
    expect(mergeConfirmation(row, candidate)).toContain("Release review");
    expect(reviewRowId({ taskId: "t", repository: "shop-api" })).toBe("t:shop-api");
    expect(reviewRowTask("t:shop-api")).toBe("t");
    expect(reviewRowTask(reviewRowId(row))).toBe("t");
  });
});
