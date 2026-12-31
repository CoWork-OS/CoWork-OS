import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  summarizePullRequest,
  type PullRequestRef,
  type PullRequestStatusResult,
} from "../../../shared/pull-request-follow-up";
import {
  watchMessage,
  type PullRequestWatchNotice,
  type WatchedSession,
} from "../../../shared/pull-request-watch";
import { PullRequestWatchService, type PullRequestWatchDeps } from "../pull-request-watch-service";
import { askWatchedSession, watchedSession, type WatchDaemon } from "../pull-request-watch-session";

vi.mock("../../utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const PR: PullRequestRef = {
  url: "https://github.com/acme/widgets/pull/42",
  owner: "acme",
  repo: "widgets",
  number: 42,
};
const HEAD = "a".repeat(40);

function reading(body: Record<string, unknown> = {}): PullRequestStatusResult {
  return {
    ok: true,
    status: summarizePullRequest(
      {
        number: 42,
        url: PR.url,
        title: "Add widgets",
        state: "OPEN",
        mergeable: "MERGEABLE",
        headRefOid: HEAD,
        baseRefName: "main",
        statusCheckRollup: [
          { __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "SUCCESS" },
        ],
        comments: [],
        reviews: [],
        ...body,
      },
      PR,
      Date.now(),
    )!,
  };
}
const FAILING = {
  statusCheckRollup: [
    { __typename: "CheckRun", name: "unit", status: "COMPLETED", conclusion: "FAILURE" },
  ],
};
const SAM = { code: 0, stderr: "", stdout: '{"data":{"viewer":{"login":"sam"}}}' };
const REPO = {
  code: 0,
  stderr: "",
  stdout: JSON.stringify({
    squashMergeAllowed: true,
    mergeCommitAllowed: true,
    rebaseMergeAllowed: false,
    viewerDefaultMergeMethod: "REBASE",
  }),
};

function setup(overrides: Partial<PullRequestWatchDeps> = {}) {
  let result = reading();
  let session: WatchedSession | null = { state: "idle", canAsk: true };
  let stored: unknown;
  const deps = {
    load: () => stored,
    save: vi.fn((value: unknown) => {
      stored = JSON.parse(JSON.stringify(value));
      return true;
    }),
    readOpened: vi.fn(async () => result),
    read: vi.fn(async () => result),
    session: () => session,
    ask: vi.fn(async () => undefined),
    tell: vi.fn((_taskId: string, _notice: PullRequestWatchNotice) => undefined),
    changed: vi.fn(),
    runGh: vi.fn(async (args: string[]) =>
      args[0] === "repo" ? REPO : args[0] === "api" ? SAM : { code: 0, stdout: "", stderr: "" },
    ),
    ...overrides,
  };
  return {
    deps,
    service: new PullRequestWatchService(deps),
    github: (body: Record<string, unknown>) => (result = reading(body)),
    session: (next: WatchedSession | null) => (session = next),
    restart: () => new PullRequestWatchService(deps),
  };
}

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-12-28T10:00:00Z") }));
afterEach(() => vi.useRealTimers());

describe("PullRequestWatchService", () => {
  it("keeps looking with no session on screen and asks the session when checks fail", async () => {
    const t = setup();
    t.service.start();
    await t.service.watch("task-1", PR.url);
    expect(t.deps.ask).not.toHaveBeenCalled();
    t.github(FAILING);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(t.deps.ask).toHaveBeenCalledTimes(1);
    expect(t.deps.ask).toHaveBeenCalledWith(
      "task-1",
      expect.stringContaining("Checks are failing on pull request #42"),
      expect.stringMatching(/^pull-request-watch-[0-9a-f]{32}$/),
    );
    t.service.stop();
  });

  it("carries on after a restart without asking twice for the same commit", async () => {
    const t = setup();
    t.github(FAILING);
    t.service.start();
    await t.service.watch("task-1", PR.url);
    expect(t.deps.ask).toHaveBeenCalledTimes(1);
    t.service.stop();

    const next = t.restart();
    next.start();
    expect(next.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.deps.ask).toHaveBeenCalledTimes(1);
    expect(t.deps.tell).toHaveBeenCalledTimes(1);
    next.stop();
  });

  it("only watches a pull request the session opened", async () => {
    const t = setup({
      readOpened: vi.fn(async () => {
        throw new Error("This session didn't open that pull request");
      }),
    });
    await expect(t.service.watch("task-1", PR.url)).rejects.toThrow("didn't open");
    await expect(t.service.watch("task-1", "https://evil.test/a/b/pull/1")).rejects.toThrow(
      "Invalid",
    );
    expect(t.service.list()).toEqual([]);
  });

  it("stops when the person says so, even while GitHub is answering", async () => {
    const t = setup();
    t.service.start();
    await t.service.watch("task-1", PR.url);
    let answer: (value: PullRequestStatusResult) => void = () => undefined;
    t.deps.read.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(t.service.unwatch(PR.url)).toEqual([]);
    answer(reading(FAILING));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(t.deps.ask).not.toHaveBeenCalled();
    expect(t.service.list()).toEqual([]);
    t.service.stop();
  });

  it("ends when the session is deleted or archived, or the pull request is merged", async () => {
    for (const end of ["session", "merged"]) {
      const merged = vi.fn();
      const t = setup({ merged });
      t.service.start();
      await t.service.watch("task-1", PR.url);
      if (end === "session") t.session(null);
      else t.github({ state: "MERGED" });
      await vi.advanceTimersByTimeAsync(3 * 60_000);
      expect(t.service.list()).toEqual([]);
      expect(t.deps.save).toHaveBeenLastCalledWith({ watches: [] });
      expect(merged.mock.calls.map(([taskId, status]) => [taskId, status.state])).toEqual(
        end === "merged" ? [["task-1", "merged"]] : [],
      );
      t.service.stop();
    }
  });
});

describe("telling the person", () => {
  it("says it again when GitHub can't be read a second time", async () => {
    const t = setup();
    t.service.start();
    await t.service.watch("task-1", PR.url);
    const signedOut = { ok: false, reason: "gh_signed_out", message: "Sign in" } as const;
    for (const times of [1, 2]) {
      t.deps.read.mockResolvedValue(signedOut);
      await vi.advanceTimersByTimeAsync(30 * 60_000);
      const told = t.deps.tell.mock.calls.filter(([, n]) => n.message.includes("can't be read"));
      expect(told).toHaveLength(times);
      t.deps.read.mockResolvedValue(reading());
      await vi.advanceTimersByTimeAsync(20 * 60_000);
    }
    t.service.stop();
  });

  it("says it again when the session can't be asked a second time", async () => {
    const t = setup();
    t.service.start();
    await t.service.watch("task-1", PR.url);
    for (const [times, sha] of [
      [1, "b"],
      [2, "c"],
    ] as const) {
      t.deps.ask.mockRejectedValue(new Error("no"));
      t.github({ ...FAILING, headRefOid: sha.repeat(40) });
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      const told = t.deps.tell.mock.calls.filter(([, n]) =>
        n.message.includes("couldn't be asked"),
      );
      expect(told).toHaveLength(times);
      t.deps.ask.mockResolvedValue(undefined);
      await vi.advanceTimersByTimeAsync(3 * 60_000);
    }
    t.service.stop();
  });
});

describe("merging", () => {
  const merges = (run: ReturnType<typeof setup>["deps"]["runGh"]) =>
    run.mock.calls.map(([args]) => args).filter((args) => args[0] === "pr");

  it("merges exactly the commit that was shown, the way the repository allows", async () => {
    const merged = vi.fn();
    const t = setup({ merged });
    t.deps.read.mockResolvedValue(reading({ state: "MERGED" }));
    expect(await t.service.merge("task-1", PR.url, HEAD, "sam")).toEqual({ merged: true });
    expect(merged).toHaveBeenCalledWith("task-1", expect.objectContaining({ state: "merged" }));
    expect(merges(t.deps.runGh)).toEqual([
      ["pr", "merge", PR.url, "--squash", "--match-head-commit", HEAD],
    ]);
  });

  it("merges on GitLab the way the project says, as the account that was shown", async () => {
    const pr: PullRequestRef = {
      url: "https://gitlab.com/acme/widgets/-/merge_requests/42",
      host: "gitlab",
      owner: "acme",
      repo: "widgets",
      number: 42,
    };
    const status = { ...reading(), status: { ...(reading() as { status: object }).status, ...pr } };
    let username = "kim";
    const runGlab = vi.fn(async (args: string[], _options?: { input?: string }) => ({
      code: 0,
      stdout: args.includes("graphql")
        ? JSON.stringify({ data: { currentUser: { username } } })
        : "",
      stderr: "",
    }));
    const t = setup({ runGlab, readOpened: vi.fn(async () => status as PullRequestStatusResult) });
    t.deps.read.mockResolvedValue({
      ...status,
      status: { ...status.status, state: "merged" },
    } as PullRequestStatusResult);
    expect(await t.service.merge("task-1", pr.url, HEAD, "sam")).toEqual({
      merged: false,
      message: "The active GitLab account is now kim, not sam. Nothing was merged.",
    });
    expect(runGlab).toHaveBeenCalledTimes(1);
    username = "sam";
    expect(await t.service.merge("task-1", pr.url, HEAD, "sam")).toEqual({ merged: true });
    const [args, options] = runGlab.mock.calls.at(-1)!;
    expect(args).toContain("projects/acme%2Fwidgets/merge_requests/42/merge");
    expect(JSON.parse(options!.input!)).toEqual({ sha: HEAD });
    expect(t.deps.runGh).not.toHaveBeenCalled();
  });

  it.each([
    ["a newer commit", { headRefOid: "b".repeat(40) }, "newer commit"],
    ["failing checks", FAILING, "Checks failing"],
    ["running checks", { statusCheckRollup: [{ name: "unit", status: "QUEUED" }] }, "running"],
    ["a missing review", { reviewDecision: "REVIEW_REQUIRED" }, "Waiting for review"],
    ["a draft", { isDraft: true }, "Draft"],
    ["an unknown merge state", { mergeable: "UNKNOWN" }, "still checking"],
  ])("refuses with %s", async (_, body, message) => {
    const t = setup();
    t.github(body);
    const result = await t.service.merge("task-1", PR.url, HEAD, "sam");
    expect(result).toMatchObject({ merged: false, message: expect.stringContaining(message) });
    expect(t.deps.runGh).not.toHaveBeenCalled();
  });

  it("shows the commit that stopped a merge at once, so the next one can go through", async () => {
    const t = setup();
    t.service.start();
    await t.service.watch("task-1", PR.url);
    const newer = "b".repeat(40);
    t.github({ headRefOid: newer });
    expect(await t.service.merge("task-1", PR.url, HEAD, "sam")).toMatchObject({
      newerCommit: true,
    });
    expect(t.service.list()[0].status?.headSha).toBe(newer);
    t.deps.read.mockResolvedValue(reading({ state: "MERGED" }));
    expect(await t.service.merge("task-1", PR.url, newer, "sam")).toEqual({ merged: true });
    expect(t.service.list()).toEqual([]);
    t.service.stop();
  });

  it("merges one that no session opened under the same guards", async () => {
    const merged = vi.fn();
    const t = setup({ merged });
    t.github({ headRefOid: "b".repeat(40) });
    expect(await t.service.merge(null, PR.url, HEAD, "sam")).toMatchObject({ newerCommit: true });
    t.github({ reviewDecision: "REVIEW_REQUIRED" });
    expect(await t.service.merge(null, PR.url, HEAD, "sam")).toMatchObject({ merged: false });
    expect(t.deps.runGh).not.toHaveBeenCalled();
    t.github({});
    t.deps.runGh.mockImplementation(async (args: string[]) => {
      if (args[0] === "pr") t.github({ state: "MERGED" });
      return args[0] === "repo"
        ? REPO
        : args[0] === "api"
          ? SAM
          : { code: 0, stdout: "", stderr: "" };
    });
    expect(await t.service.merge(null, PR.url, HEAD, "sam")).toEqual({ merged: true });
    expect(merges(t.deps.runGh)).toEqual([
      ["pr", "merge", PR.url, "--squash", "--match-head-commit", HEAD],
    ]);
    expect(t.deps.readOpened).not.toHaveBeenCalled();
    expect(merged).not.toHaveBeenCalled();
  });

  it("asks the watching session first, also when nobody names it", async () => {
    const t = setup();
    await t.service.watch("task-1", PR.url);
    t.session({ state: "busy", canAsk: true });
    expect(await t.service.merge(null, PR.url, HEAD, "sam")).toMatchObject({ merged: false });
    expect(t.deps.runGh).not.toHaveBeenCalled();
    t.service.stop();
  });

  it("refuses while the session works, and reports GitHub's refusal", async () => {
    const t = setup();
    t.session({ state: "busy", canAsk: true });
    expect(await t.service.merge("task-1", PR.url, HEAD, "sam")).toMatchObject({ merged: false });
    expect(t.deps.runGh).not.toHaveBeenCalled();
    t.session({ state: "idle", canAsk: true });
    t.deps.runGh.mockImplementation(async (args: string[]) =>
      args[0] === "repo"
        ? REPO
        : args[0] === "api"
          ? SAM
          : { code: 1, stdout: "", stderr: "protected branch" },
    );
    expect(await t.service.merge("task-1", PR.url, HEAD, "sam")).toMatchObject({
      merged: false,
      message:
        "GitHub refused the merge. The account sam may not be allowed to merge here, or a rule stopped it. Open it on GitHub to see.",
    });
  });

  it("merges nothing once another account is active than the one shown", async () => {
    const t = setup();
    expect(await t.service.merge("task-1", PR.url, HEAD, "sam-work")).toEqual({
      merged: false,
      message: "The active GitHub account is now sam, not sam-work. Nothing was merged.",
    });
    expect(merges(t.deps.runGh)).toEqual([]);
  });
});

describe("the session side", () => {
  const daemon = (task: Record<string, unknown> | undefined, runtime = {}) =>
    ({
      getTask: () => task,
      getWatchdogTaskRuntime: () => runtime,
      sendMessage: vi.fn(async () => ({ queued: false, deliveryStatus: "delivered" })),
    }) as unknown as WatchDaemon;

  it("reads what the session can take", () => {
    const task = { id: "t", status: "completed" };
    expect(watchedSession(daemon(undefined), "t")).toBeNull();
    expect(watchedSession(daemon({ ...task, sessionArchived: true }), "t")).toBeNull();
    expect(watchedSession(daemon(task), "t")).toEqual({ state: "idle", canAsk: true });
    expect(watchedSession(daemon(task, { executorRunning: true }), "t")?.state).toBe("busy");
    expect(
      watchedSession(daemon(task, { executorRunning: true, waitingForUser: true }), "t")?.state,
    ).toBe("waiting");
    expect(watchedSession(daemon({ ...task, status: "cancelled" }), "t")?.state).toBe("stopped");
    expect(watchedSession(daemon({ ...task, parentTaskId: "p" }), "t")?.canAsk).toBe(false);
    expect(watchedSession(daemon({ ...task, source: "cron" }), "t")?.canAsk).toBe(false);
  });

  it("never asks an agent that only takes messages the person sends", () => {
    const own = { kind: "acpx", agent: "claude" };
    const task = { id: "t", status: "completed", agentConfig: { externalRuntime: own } };
    expect(watchedSession(daemon(task), "t")).toEqual({ state: "idle", canAsk: false });
  });

  it("limits an unattended turn to comments by the repository's own people", () => {
    expect(watchMessage(PR, ["review_comments"])).toContain("Act only on comments");
    expect(watchMessage(PR, ["failing_checks"])).not.toContain("Act only on comments");
  });

  it("sends a notice from CoWork, never the person's own words", async () => {
    const host = daemon({ id: "t", status: "completed" });
    await askWatchedSession(host, "t", "hello", "id-1");
    const options = vi.mocked(host.sendMessage).mock.calls[0][4];
    expect(options).toMatchObject({
      messageSource: "agent",
      notificationKind: "pull_request",
      messageId: "id-1",
    });
    expect(options).not.toHaveProperty("textProvenance");
  });
});
