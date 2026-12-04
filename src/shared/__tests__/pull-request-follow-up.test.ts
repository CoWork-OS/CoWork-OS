import { describe, expect, it } from "vitest";
import {
  isPullRequestCreateCommand,
  isPullRequestCreateTool,
  parsePullRequestUrl,
  pullRequestHeadline,
  pullRequestsOpenedIn,
  pullRequestTone,
  pullRequestUrlsIn,
  repairChoices,
  repairMessage,
  summarizePullRequest,
  type PullRequestRef,
} from "../pull-request-follow-up";

const PR: PullRequestRef = {
  url: "https://github.com/acme/widgets/pull/42",
  owner: "acme",
  repo: "widgets",
  number: 42,
};

describe("parsePullRequestUrl", () => {
  it("accepts a plain GitHub pull request URL", () => {
    expect(parsePullRequestUrl("https://github.com/acme/widgets/pull/42")).toEqual(PR);
    expect(parsePullRequestUrl("  https://github.com/acme/widgets/pull/42 ")).toEqual(PR);
  });

  it("rejects other hosts, sub-pages, queries and odd names", () => {
    for (const value of [
      "http://github.com/acme/widgets/pull/42",
      "https://github.com.evil.test/acme/widgets/pull/42",
      "https://github.com/acme/widgets/pull/42/files",
      "https://github.com/acme/widgets/pull/42?x=1",
      "https://github.com/acme/widgets/issues/42",
      "https://github.com/acme/widgets/pull/0",
      "https://github.com/acme/../pull/1",
      "https://github.com/-acme/widgets/pull/1",
      42,
      null,
    ]) {
      expect(parsePullRequestUrl(value)).toBeNull();
    }
  });
});

describe("pullRequestUrlsIn", () => {
  it("finds each URL once, ignoring sub-pages", () => {
    const text = [
      "Creating pull request for feat into main",
      "https://github.com/acme/widgets/pull/42",
      "see https://github.com/acme/widgets/pull/42 again",
      "https://github.com/acme/widgets/pull/43/files",
      "https://github.com/other/repo/pull/7.",
    ].join("\n");
    expect(pullRequestUrlsIn(text).map((ref) => ref.url)).toEqual([
      "https://github.com/acme/widgets/pull/42",
      "https://github.com/other/repo/pull/7",
    ]);
  });
});

describe("what counts as opening a pull request", () => {
  it("recognizes gh pr create, alone or chained", () => {
    expect(isPullRequestCreateCommand("gh pr create --fill")).toBe(true);
    expect(isPullRequestCreateCommand("git push -u origin x && gh pr create --title t")).toBe(true);
    expect(isPullRequestCreateCommand("gh pr view 42")).toBe(false);
    expect(isPullRequestCreateCommand("echo gh pr createx")).toBe(false);
    expect(isPullRequestCreateCommand("GH_HOST=github.com /opt/homebrew/bin/gh pr create")).toBe(
      true,
    );
    expect(isPullRequestCreateCommand('gh pr create --title "a; b" --body x')).toBe(true);
  });

  it("doesn't count gh pr create that is only text another command prints", () => {
    expect(isPullRequestCreateCommand('echo "gh pr create"; echo done')).toBe(false);
    expect(isPullRequestCreateCommand("echo 'x && gh pr create'")).toBe(false);
    expect(isPullRequestCreateCommand("echo gh pr create")).toBe(false);
  });

  it("recognizes connector create_pull_request tools", () => {
    expect(isPullRequestCreateTool("mcp_github_create_pull_request")).toBe(true);
    expect(isPullRequestCreateTool("create_pull_request")).toBe(true);
    expect(isPullRequestCreateTool("mcp_github_list_pull_requests")).toBe(false);
  });
});

describe("pullRequestsOpenedIn", () => {
  it("lists PRs from gh pr create output and connector results, not ones merely viewed", () => {
    const events = [
      {
        type: "tool_call",
        payload: { tool: "run_command", toolUseId: "a", input: { command: "gh pr view 9" } },
      },
      {
        type: "tool_result",
        payload: {
          tool: "run_command",
          toolUseId: "a",
          result: { stdout: "https://github.com/acme/widgets/pull/9" },
        },
      },
      {
        type: "tool_call",
        payload: {
          tool: "run_command",
          toolUseId: "b",
          input: { command: "git push && gh pr create --fill" },
        },
      },
      {
        type: "tool_result",
        payload: {
          tool: "run_command",
          toolUseId: "b",
          result: { stdout: "\nhttps://github.com/acme/widgets/pull/42\n", exitCode: 0 },
        },
      },
      {
        type: "tool_result",
        payload: {
          tool: "mcp_github_create_pull_request",
          result: {
            content: [{ type: "text", text: '{"html_url":"https://github.com/acme/api/pull/5"}' }],
          },
        },
      },
      {
        type: "assistant_message",
        payload: { message: "https://github.com/acme/widgets/pull/77" },
      },
    ];
    expect(pullRequestsOpenedIn(events).map((ref) => ref.number)).toEqual([42, 5]);
  });

  it("counts a PR that already existed, which gh pr create reports on stderr", () => {
    const events = [
      {
        type: "tool_call",
        payload: { tool: "run_command", toolUseId: "c", input: { command: "gh pr create" } },
      },
      {
        type: "tool_result",
        payload: {
          tool: "run_command",
          toolUseId: "c",
          result: {
            exitCode: 1,
            stderr:
              'a pull request for branch "x" into branch "main" already exists:\nhttps://github.com/acme/widgets/pull/42',
          },
        },
      },
    ];
    expect(pullRequestsOpenedIn(events)).toEqual([PR]);
  });
});

describe("summarizePullRequest", () => {
  const base = {
    number: 42,
    url: PR.url,
    title: "Add widgets",
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "",
    headRefName: "feat",
    baseRefName: "main",
    comments: [],
    reviews: [],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
      { __typename: "CheckRun", name: "skip", status: "COMPLETED", conclusion: "SKIPPED" },
    ],
  };

  it("summarizes a clean PR as ready to merge", () => {
    const status = summarizePullRequest(base, PR, 1)!;
    expect(status.state).toBe("open");
    expect(status.checks).toEqual({
      passed: 2,
      failed: 0,
      cancelled: 0,
      pending: 0,
      failingNames: [],
      cancelledNames: [],
    });
    expect(status.blockers).toEqual([]);
    expect(pullRequestHeadline(status)).toBe("Ready to merge");
    expect(pullRequestTone(status)).toBe("good");
    expect(repairChoices(status)).toEqual([]);
  });

  it("lists blockers, most pressing first, and the Repair choices that fit", () => {
    const status = summarizePullRequest(
      {
        ...base,
        mergeable: "CONFLICTING",
        mergeStateStatus: "DIRTY",
        reviewDecision: "CHANGES_REQUESTED",
        comments: [{ body: "hi" }],
        reviews: [{ body: "please rename" }, { body: "" }],
        statusCheckRollup: [
          { __typename: "CheckRun", name: "test", status: "COMPLETED", conclusion: "FAILURE" },
          { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "CANCELLED" },
          { __typename: "StatusContext", context: "ci/lint", state: "ERROR" },
          { __typename: "CheckRun", name: "e2e", status: "IN_PROGRESS", conclusion: "" },
        ],
      },
      PR,
      1,
    )!;
    expect(status.checks).toEqual({
      passed: 0,
      failed: 2,
      cancelled: 1,
      pending: 1,
      failingNames: ["test", "ci/lint"],
      cancelledNames: ["build"],
    });
    expect(status.blockers).toEqual([
      "conflicts",
      "failing_checks",
      "cancelled_checks",
      "changes_requested",
    ]);
    expect(status.comments).toBe(2);
    expect(pullRequestHeadline(status)).toBe("Has merge conflicts");
    expect(pullRequestTone(status)).toBe("bad");
    expect(repairChoices(status)).toEqual([
      "failing_checks",
      "cancelled_checks",
      "review_comments",
      "conflicts",
    ]);
  });

  it("offers a retry for cancelled checks without reporting a failure", () => {
    const status = summarizePullRequest(
      {
        ...base,
        statusCheckRollup: [{ name: "build", status: "completed", conclusion: "cancelled" }],
      },
      PR,
      1,
    )!;
    expect(status.blockers).toEqual(["cancelled_checks"]);
    expect(pullRequestHeadline(status)).toBe("Checks cancelled");
    expect(pullRequestTone(status)).toBe("waiting");
    expect(repairChoices(status)).toEqual(["cancelled_checks"]);
    expect(repairChoices({ ...status, state: "merged" })).toEqual([]);
  });

  it("shows running checks, review needed and drafts as waiting", () => {
    const status = summarizePullRequest(
      {
        ...base,
        isDraft: true,
        reviewDecision: "REVIEW_REQUIRED",
        statusCheckRollup: [{ __typename: "CheckRun", name: "build", status: "QUEUED" }],
      },
      PR,
      1,
    )!;
    expect(status.state).toBe("draft");
    expect(status.blockers).toEqual(["pending_checks", "review_required", "draft"]);
    expect(pullRequestHeadline(status)).toBe("Checks running");
    expect(pullRequestTone(status)).toBe("waiting");
  });

  it("has no blockers or repairs once merged or closed", () => {
    const merged = summarizePullRequest(
      { ...base, state: "MERGED", mergeable: "CONFLICTING" },
      PR,
      1,
    )!;
    expect(merged.blockers).toEqual([]);
    expect(pullRequestHeadline(merged)).toBe("Merged");
    expect(repairChoices(merged)).toEqual([]);
    expect(pullRequestHeadline(summarizePullRequest({ ...base, state: "CLOSED" }, PR, 1)!)).toBe(
      "Closed",
    );
  });

  it("refuses an answer for a different pull request", () => {
    expect(summarizePullRequest({ ...base, number: 41 }, PR, 1)).toBeNull();
    expect(
      summarizePullRequest({ ...base, url: "https://github.com/x/y/pull/42" }, PR, 1),
    ).toBeNull();
    expect(summarizePullRequest([], PR, 1)).toBeNull();
  });

  it("strips control characters from GitHub-supplied text", () => {
    const bell = String.fromCharCode(7);
    const rtlOverride = String.fromCharCode(0x202e);
    const status = summarizePullRequest(
      { ...base, title: `Add${bell} widgets${rtlOverride}` },
      PR,
      1,
    )!;
    expect(status.title).toBe("Add  widgets");
  });
});

describe("repairMessage", () => {
  it("is fixed text naming only the PR", () => {
    for (const kind of [
      "failing_checks",
      "cancelled_checks",
      "review_comments",
      "conflicts",
    ] as const) {
      const message = repairMessage(kind, PR);
      expect(message).toContain("#42");
      expect(message).toContain(PR.url);
    }
  });

  it("directs the retry to still-cancelled jobs on the current head", () => {
    expect(repairMessage("cancelled_checks", PR)).toContain(
      "retry only the GitHub Actions jobs that are still cancelled on that commit",
    );
  });
});
