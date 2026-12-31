import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { DraftModel } from "../../../../shared/draft-model";
import type { ConnectedAgentsState } from "../../../../shared/connected-agents";
import {
  CLAUDE_CODE_LIMITS_UNCHECKED,
  CLAUDE_CODE_RUNTIME_CONFIG,
} from "../../../../shared/claude-code-runtime";
import { comparisonProgramAccess, comparisonProgramProblem } from "../comparison-programs";
import { BUILTIN_ACCESS_PROFILES } from "../../../../shared/access-profiles";
import { comparisonBudget, LaunchOptions } from "../RepositoryLaunchControls";
import { ExistingEdits, editStatus } from "../ExistingEdits";
import { currentRepositoryBase } from "../useRepositoryPreview";
import {
  comparisonCheckout,
  comparisonProblem,
  launchRepositoryTask,
  modelFromPicker,
  previewProblem,
  repositoryShortcut,
  type LaunchRepositoryRequest,
  type RepositoryPreview,
} from "../repository-launch";

const firstModel: DraftModel = {
  providerType: "openai",
  modelKey: "test-a",
  reasoningEffort: "high",
};
const alternative: DraftModel = {
  providerType: "azure",
  modelKey: "test-b",
  reasoningEffort: "low",
};
const commit = "b".repeat(40);
const preview: RepositoryPreview = {
  workspaceId: "ws",
  info: {
    workspaceId: "ws",
    available: true,
    branches: ["main", "release"],
    currentBranch: "main",
    dirtyFiles: 1,
    headCommit: "a".repeat(40),
  },
  checkout: { mode: "compare", branch: "release", alternative, check: "  npm test  " },
  commit,
};

function request(changes: Partial<LaunchRepositoryRequest> = {}) {
  const create = vi.fn<LaunchRepositoryRequest["create"]>(async (_name, options) => {
    options.onCreated?.(`task-${options.agentConfig?.compareVariant}`);
    return true;
  });
  const resolveBase = vi.fn(async () => ({ commit }));
  const onPartial = vi.fn();
  const choices = [
    changes.firstModel ?? firstModel,
    changes.preview?.checkout.alternative ?? alternative,
  ];
  const getProviderModels = vi.fn<LaunchRepositoryRequest["catalog"]["getProviderModels"]>(
    async (provider) =>
      choices
        .filter((model) => model.providerType === provider)
        .map((model) => ({
          key: model.modelKey,
          displayName: model.modelKey,
          description: "",
          reasoningEfforts: model.reasoningEffort ? [model.reasoningEffort] : [],
        })),
  );
  const options: LaunchRepositoryRequest = {
    preview,
    title: "Handle duplicate orders",
    firstModel,
    catalog: {
      getLLMConfigStatus: async () => ({
        providers: choices.map((model) => ({ type: model.providerType, configured: true })),
      }),
      getProviderModels,
    },
    create,
    resolveBase,
    options: { accessProfileId: "ask_for_approval", agentConfig: { connectorsOff: ["private"] } },
    groupId: () => "group-one",
    isCurrent: () => true,
    onPartial,
    ...changes,
  };
  return { options, create, resolveBase, onPartial, getProviderModels };
}

describe("Repository launch", () => {
  it("only enables a refreshed launch after both repository and selected branch are current", () => {
    const info = preview.info!;
    const old = { workspaceId: info.workspaceId, info, refreshKey: 0 };
    const fresh = { ...old, info: { ...info }, refreshKey: 1 };
    const branch = { info, branch: "release", commit };
    expect(currentRepositoryBase(old, 0, "release", branch)?.commit).toBe(commit);
    expect(currentRepositoryBase(old, 1, "release", branch)).toBeUndefined();
    expect(currentRepositoryBase(old, 1, undefined)).toBeUndefined();
    expect(currentRepositoryBase(fresh, 1, "release", branch)).toBeUndefined();
    expect(
      currentRepositoryBase(fresh, 1, "release", { ...branch, info: fresh.info, commit: "b" })
        ?.commit,
    ).toBe("b");
    expect(currentRepositoryBase(fresh, 1, undefined)?.commit).toBe(info.headCommit);
  });
  it("keeps B on its original model after A changes, and never chooses a program or unavailable model implicitly", () => {
    const catalog = [{ type: firstModel.providerType, configured: true }];
    const pair = comparisonCheckout({ mode: "local" }, firstModel, undefined, catalog);
    expect(pair.alternative).toEqual(firstModel);
    expect(comparisonCheckout(pair, alternative, undefined, catalog).alternative).toEqual(
      firstModel,
    );
    expect(
      comparisonCheckout({ mode: "local" }, firstModel, { kind: "claude-code" }, catalog)
        .alternative,
    ).toBeUndefined();
    expect(
      comparisonCheckout({ mode: "local" }, firstModel, undefined, []).alternative,
    ).toBeUndefined();
  });
  it("uses prompt shortcuts without taking typing, alternate modifiers or IME input", () => {
    const mac = {
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: true,
      key: "M",
      isComposing: false,
      repeat: false,
    };
    expect(repositoryShortcut(mac, true)).toBe("models");
    expect(repositoryShortcut({ ...mac, key: "o" }, true)).toBe("checkout");
    expect(repositoryShortcut({ ...mac, metaKey: false, ctrlKey: true }, false)).toBe("models");
    expect(repositoryShortcut(mac, false)).toBeUndefined();
    for (const change of [
      { shiftKey: false },
      { altKey: true },
      { ctrlKey: true },
      { key: "L" },
      { repeat: true },
      { isComposing: true },
      { metaKey: false },
    ])
      expect(repositoryShortcut({ ...mac, ...change }, true)).toBeUndefined();
  });

  it("asks only for what a new branch or a comparison still needs", () => {
    const render = (
      snapshot: RepositoryPreview,
      options: Partial<Parameters<typeof LaunchOptions>[0]> = {},
    ) =>
      renderToStaticMarkup(
        <LaunchOptions
          preview={snapshot}
          checkRequired
          firstModel={firstModel}
          models={[]}
          onCheckout={vi.fn()}
          onRefresh={vi.fn()}
          onSubmit={vi.fn()}
          busy={false}
          {...options}
        />,
      );
    expect(render({ ...preview, checkout: { mode: "local" } })).toBe("");

    const branch = { ...preview, checkout: { mode: "worktree" as const } };
    const solo = render(branch);
    expect(solo).toContain("Check command for this branch");
    expect(solo).toContain(`Starting commit ${commit}`);
    expect(solo).toContain("Your existing edits stay in the folder.");
    expect(solo).not.toContain("Approach B");
    expect(solo).not.toContain("budget");
    expect(render(branch, { offerCheck: false })).not.toContain("<input");

    const program = render(branch, { manualCheck: true });
    expect(program).toContain("Manual check command for Branch review");
    expect(program).toContain("select Run checks");
    expect(program).not.toContain("Check before finishing");

    const compare = render(preview);
    expect(compare).toContain(commit);
    expect(compare).toContain("Approach B");
    expect(compare).toContain("Check command for both approaches");
    expect(compare).toContain("2 runs");
    expect(compare).toContain("A · OpenAI");
    expect(compare).toContain("B · Azure");
    expect(compare).toContain("Cost unknown");
    expect(compare).not.toContain("versions");

    const three = { ...preview, checkout: { ...preview.checkout, variants: 3 as const } };
    const build = render(three, { offerThirdRun: true, checkRequired: false });
    expect(build).toContain('aria-label="Number of versions: 3 versions"');
    expect(build).toContain("Check command for all versions");
    expect(build).toContain("3 runs");
    expect(build).not.toContain('required=""');

    // A program allows only two versions, so three already chosen can still be changed.
    expect(render(three, { offerThirdRun: false })).toContain("Number of versions: 3 versions");

    const subfolder = { ...preview, info: { ...preview.info!, isSubfolder: true } };
    for (const mode of ["local", "worktree", "compare"] as const)
      expect(render({ ...subfolder, checkout: { mode } })).toContain(
        "Git actions can also affect files outside",
      );
  });

  it("shows what stops a launch in place of the commit, with a way to read the folder again", () => {
    const render = (error?: string) =>
      renderToStaticMarkup(
        <LaunchOptions
          preview={{ ...preview, checkout: { mode: "worktree" }, error }}
          problem="This branch is unavailable."
          firstModel={firstModel}
          models={[]}
          onCheckout={vi.fn()}
          onRefresh={vi.fn()}
          onSubmit={vi.fn()}
          busy={false}
        />,
      );
    expect(render()).toContain("This branch is unavailable.");
    expect(render()).not.toContain(commit);
    expect(render()).not.toContain("Refresh");
    expect(render("Could not read Git")).toContain("Refresh");
  });

  it("makes local inspection discoverable only with a supported host and pending changes", () => {
    const render = (count: number) =>
      renderToStaticMarkup(<ExistingEdits workspaceId="ws" count={count} isolated={false} />);
    try {
      vi.stubGlobal("window", { electronAPI: { getRepositoryPreflight: vi.fn() } });
      expect(render(2)).toContain('aria-label="Inspect 2 existing edits"');
      expect(render(0)).not.toContain("<button");
      vi.stubGlobal("window", { coworkBrowserHost: true });
      expect(render(2)).not.toContain("<button");
      expect(["??", " M", "MM", "R ", "UU"].map(editStatus)).toEqual([
        "New",
        "Modified",
        "Modified · Partly staged",
        "Renamed · Staged",
        "Conflict",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports the configured budget without inventing costs or quotas", () => {
    expect(comparisonBudget(undefined)).toBe("Budget unavailable");
    expect(comparisonBudget({ costBudgetEnabled: false, maxCostPerTask: 10 })).toBe(
      "No task cost limit",
    );
    expect(comparisonBudget({ costBudgetEnabled: true, maxCostPerTask: 12.5 })).toBe(
      "$12.50 budget per run",
    );
  });

  it("pins both tasks to the previewed commit, independently scoped models and the same check", async () => {
    const { options, create, resolveBase, onPartial } = request();
    expect(await launchRepositoryTask(options)).toBe(true);
    expect(resolveBase).toHaveBeenCalledExactlyOnceWith({ workspaceId: "ws", branch: "release" });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]?.[1].openAfterCreate).toBe(false);
    expect(create.mock.calls[1]?.[1].openAfterCreate).not.toBe(false);
    for (const [i, [title, task]] of create.mock.calls.entries()) {
      const expected = i ? alternative : firstModel;
      expect(title).toBe(`Approach ${i ? "B" : "A"} · Handle duplicate orders`);
      expect(task.accessProfileId).toBe("ask_for_approval");
      expect(task.agentConfig).toEqual({
        connectorsOff: ["private"],
        worktreeMode: "worktree",
        worktreeBaseBranch: "release",
        worktreeBaseCommit: commit,
        modelPinned: true,
        modelKey: expected.modelKey,
        providerType: expected.providerType,
        modelOptions: { reasoningEffort: expected.reasoningEffort },
        compareGroupId: "group-one",
        compareVariant: i + 1,
        compareCheckCommand: "npm test",
      });
      expect(task.agentConfig?.taskOrigin).toBeUndefined();
    }
    expect(onPartial).not.toHaveBeenCalled();
  });

  it("puts the check on a solo branch and keeps it out of the local checkout", async () => {
    for (const mode of ["local", "worktree"] as const) {
      const { options, create } = request({
        preview: { ...preview, checkout: { mode, check: " npm test " } },
      });
      expect(await launchRepositoryTask(options)).toBe(true);
      const config = create.mock.calls[0]?.[1].agentConfig;
      expect(config?.worktreeCheckCommand).toBe(mode === "worktree" ? "npm test" : undefined);
      expect(config?.compareGroupId).toBeUndefined();
    }
  });
  it("uses explicit local or a single isolated branch without a comparison or personal Build", async () => {
    for (const mode of ["local", "worktree"] as const) {
      const { options, create, resolveBase } = request({
        preview: { ...preview, checkout: { mode } },
      });
      expect(await launchRepositoryTask(options)).toBe(true);
      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]?.[1].agentConfig).toEqual({
        connectorsOff: ["private"],
        worktreeMode: mode,
        ...(mode === "worktree" ? { worktreeBaseCommit: commit } : {}),
      });
      expect(resolveBase).toHaveBeenCalledTimes(mode === "worktree" ? 1 : 0);
    }
  });

  it("refuses a moved base, mismatched workspace, missing branch, missing check, read-only profile or stale owner", async () => {
    const { options, create } = request();
    await expect(
      launchRepositoryTask({ ...options, resolveBase: async () => ({ commit: "c".repeat(40) }) }),
    ).rejects.toThrow("commit changed");
    const stale = vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
    expect(await launchRepositoryTask({ ...options, isCurrent: stale })).toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect(previewProblem({ ...preview, workspaceId: "other" })).toBeTruthy();
    expect(
      previewProblem({ ...preview, checkout: { ...preview.checkout, branch: "gone" } }),
    ).toContain("branch");
    expect(
      previewProblem({ ...preview, checkout: { ...preview.checkout, check: "  " } }),
    ).toContain("command");
    expect(
      previewProblem(preview, { ...BUILTIN_ACCESS_PROFILES[0], shellAccess: false }),
    ).toContain("checks");
    expect(
      previewProblem(preview, { ...BUILTIN_ACCESS_PROFILES[0], sandbox: "read-only" }),
    ).toContain("writable");
    expect(comparisonProblem({}, true)).toBeUndefined();
    expect(comparisonProblem({ agentConfig: { temporary: true } }, true)).toContain("temporary");
    expect(comparisonProblem({ executionMode: "plan" }, false)).toContain("Do");
    expect(comparisonProblem({ collaborativeMode: true }, false)).toContain("single agent");
  });

  it("checks both live catalogs before starting A, including a removed model or effort on B", async () => {
    for (const reason of ["model", "effort", "provider"]) {
      const { options, create, getProviderModels } = request();
      if (reason === "provider") {
        options.catalog.getLLMConfigStatus = async () => ({
          providers: [{ type: firstModel.providerType, configured: true }],
        });
      } else {
        getProviderModels
          .mockResolvedValueOnce([
            {
              key: firstModel.modelKey,
              displayName: "A",
              description: "",
              reasoningEfforts: ["high"],
            },
          ])
          .mockResolvedValueOnce(
            reason === "model"
              ? []
              : [
                  {
                    key: alternative.modelKey,
                    displayName: "B",
                    description: "",
                    reasoningEfforts: ["high"],
                  },
                ],
          );
      }
      await expect(launchRepositoryTask(options)).rejects.toThrow(
        new RegExp("Approach B.*" + reason),
      );
      expect(create).not.toHaveBeenCalled();
    }
    const { options, create } = request({
      preview: { ...preview, checkout: { mode: "worktree", check: "npm test" } },
      options: { executionMode: "plan" },
    });
    await expect(launchRepositoryTask(options)).rejects.toThrow("Choose Do");
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps the first task visible and preserves the draft if only one task starts", async () => {
    for (const fail of [false, true]) {
      const { options, create, onPartial } = request();
      create.mockImplementationOnce(async (_name, task) => {
        task.onCreated?.("one");
        return true;
      });
      if (fail) create.mockRejectedValueOnce(new Error("second rejected"));
      else create.mockResolvedValueOnce(false);
      expect(await launchRepositoryTask(options)).toBe(false);
      if (fail) expect(onPartial).toHaveBeenCalledExactlyOnceWith("one", "second rejected");
      else expect(onPartial).toHaveBeenCalledExactlyOnceWith("one");
    }
    const { options, create, onPartial } = request();
    create.mockResolvedValueOnce(false);
    expect(await launchRepositoryTask(options)).toBe(false);
    expect(create).toHaveBeenCalledTimes(1);
    expect(onPartial).not.toHaveBeenCalled();
  });

  it("omits a saved effort when the selected model does not offer it", () => {
    expect(
      modelFromPicker(firstModel, [
        { key: "test-a", displayName: "A", description: "", reasoningEfforts: ["low"] },
      ]),
    ).toEqual({ providerType: "openai", modelKey: "test-a" });
  });

  it("does not copy A's effort or context into a second model without effort controls", async () => {
    const { options, create } = request({
      options: {
        agentConfig: { modelOptions: { reasoningEffort: "high", contextWindow: 65536 } },
      },
      preview: {
        ...preview,
        checkout: {
          ...preview.checkout,
          alternative: { providerType: "ollama", modelKey: "local" },
        },
      },
    });
    await launchRepositoryTask(options);
    expect(create.mock.calls[0][1].agentConfig?.modelOptions).toEqual({ reasoningEffort: "high" });
    expect(create.mock.calls[1][1].agentConfig?.modelOptions).toBeUndefined();
  });
});

describe("installed program comparison", () => {
  const full = BUILTIN_ACCESS_PROFILES.find((profile) => profile.id === "full_access")!;
  const ask = BUILTIN_ACCESS_PROFILES.find((profile) => profile.id === "ask_for_approval")!;
  const claude = {
    enabled: true,
    newSession: { chosen: false },
    limits: CLAUDE_CODE_LIMITS_UNCHECKED,
    status: {
      installed: true,
      supported: true,
      signedIn: true,
      method: "claude_account" as const,
      checkedAt: 1,
    },
  };
  const first = { kind: "claude-code" as const, model: "sonnet" as const, effort: "high" as const };
  const second = {
    kind: "agent" as const,
    agentId: "00000000-0000-4000-8000-000000000001",
    choices: { model: "mini" },
  };
  const connected: ConnectedAgentsState = {
    chosen: null,
    programs: [{ program: "opencode", installed: true }],
    agents: [
      {
        id: second.agentId,
        name: "OpenCode",
        program: "opencode",
        enabled: true,
        variables: [],
        status: { state: "ready", signIn: [] },
        choices: {},
        options: [
          {
            id: "model",
            kind: "model",
            name: "Model",
            current: "mini",
            values: [{ value: "mini", name: "Mini" }],
          },
        ],
      },
    ],
  };
  const checkout = { ...preview.checkout, alternative: undefined, alternativeProgram: second };
  const offers = { claude, agents: connected.agents, installed: connected.programs };
  it("explains the installed agent's own control over permissions irrespective of which side uses it", () => {
    expect(comparisonProgramAccess(first, second, full, offers)).toMatch(
      /Both runs use Full access.*OpenCode runs outside.*decides when to ask/,
    );
    expect(comparisonProgramAccess(second, first, full, offers)).toBe(
      comparisonProgramAccess(first, second, full, offers),
    );
    expect(comparisonProgramAccess(undefined, first, ask, offers)).toContain(
      "Claude Code asks you",
    );
  });
  function pair() {
    const result = request({
      access: full,
      firstProgram: first,
      preview: { ...preview, checkout },
      options: {
        accessProfileId: full.id,
        agentConfig: {
          modelKey: "inherited",
          modelOptions: { reasoningEffort: "max" },
          modelPinned: true,
          providerType: "openai",
          externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG,
        },
      },
    });
    result.options.catalog.getConnectedAgents = vi.fn(async () => connected);
    result.options.catalog.getClaudeCodeState = vi.fn(async () => claude);
    return result;
  }
  it("uses each program's own options and the same check, without connecting a native model", async () => {
    const { options, create, resolveBase, getProviderModels } = pair();
    const status = (options.catalog.getLLMConfigStatus = vi.fn());
    expect(await launchRepositoryTask(options)).toBe(true);
    expect(resolveBase).toHaveBeenCalledOnce();
    expect(status).not.toHaveBeenCalled();
    expect(getProviderModels).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(2);
    const [a, b] = create.mock.calls.map(([, input]) => input);
    expect(a.agentConfig?.externalRuntime).toEqual({
      ...CLAUDE_CODE_RUNTIME_CONFIG,
      model: "sonnet",
      effort: "high",
    });
    expect(b.agentConfig?.externalRuntime).toEqual({
      kind: "agent",
      agentId: second.agentId,
      name: "OpenCode",
      options: second.choices,
    });
    for (const [index, input] of [a, b].entries()) {
      expect(input).toMatchObject({
        accessProfileId: full.id,
        generateTitle: false,
        agentConfig: {
          compareGroupId: "group-one",
          compareVariant: index + 1,
          compareCheckCommand: "npm test",
          worktreeMode: "worktree",
          worktreeBaseBranch: "release",
          worktreeBaseCommit: commit,
        },
      });
      for (const key of ["modelKey", "modelOptions", "modelPinned", "providerType", "llmProfile"])
        expect(input.agentConfig).not.toHaveProperty(key);
    }
  });
  it("uses one native model in either position without carrying a program or model over", async () => {
    for (const installedFirst of [true, false]) {
      const { options, create, getProviderModels } = pair();
      if (installedFirst) {
        options.preview = preview;
        options.access = ask;
        options.options!.accessProfileId = ask.id;
      } else {
        options.firstProgram = undefined;
        options.options!.agentConfig = {};
      }
      expect(await launchRepositoryTask(options)).toBe(true);
      expect(getProviderModels).toHaveBeenCalledOnce();
      const nativeIndex = installedFirst ? 1 : 0;
      const native = create.mock.calls[nativeIndex][1].agentConfig;
      const installed = create.mock.calls[1 - nativeIndex][1].agentConfig;
      expect(native?.externalRuntime).toBeUndefined();
      expect(native?.modelKey).toBe(installedFirst ? "test-b" : "test-a");
      expect(native?.modelOptions?.reasoningEffort).toBe(installedFirst ? "low" : "high");
      expect(installed?.modelKey).toBeUndefined();
      expect(installed?.externalRuntime?.kind).toBe(installedFirst ? "acpx" : "agent");
    }
  });
  it("disallows implicit second sources, duplicate programs, incompatible access and stale options", async () => {
    expect(
      comparisonProgramProblem({ ...checkout, alternativeProgram: undefined }, first, offers, full),
    ).toContain("approach B");
    expect(
      comparisonProgramProblem({ ...checkout, alternativeProgram: first }, first, offers, full),
    ).toContain("different");
    expect(comparisonProgramProblem({ ...checkout, variants: 3 }, first, offers, full)).toContain(
      "two",
    );
    expect(comparisonProgramProblem({ ...checkout, check: "" }, first, offers, full)).toContain(
      "same check",
    );
    // OpenCode can be made to ask first; other agents can't.
    expect(comparisonProgramProblem(checkout, first, offers, ask)).toBeUndefined();
    const other = connected.agents.map((agent) => ({ ...agent, program: "copilot" as const }));
    expect(comparisonProgramProblem(checkout, first, { ...offers, agents: other }, ask)).toContain(
      "Full access",
    );
    expect(comparisonProgramProblem(checkout, first, offers, full, { temporary: true })).toContain(
      "temporary",
    );
    for (const state of [
      { ...connected, agents: [] },
      { ...connected, programs: [] },
      { ...connected, agents: [{ ...connected.agents[0], options: [] }] },
    ]) {
      const { options, create } = pair();
      options.catalog.getConnectedAgents = async () => state;
      await expect(launchRepositoryTask(options)).rejects.toThrow();
      expect(create).not.toHaveBeenCalled();
    }
  });
});
