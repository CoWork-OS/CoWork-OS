import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { summarizePullRequest, type PullRequestRef } from "../../../shared/pull-request-follow-up";
import { mergePullRequestLists } from "../../hooks/useTaskPullRequests";
import { describeChecks, PullRequestDetails } from "../PullRequestFollowUp/PullRequestChips";

const PR: PullRequestRef = {
  url: "https://github.com/acme/widgets/pull/42",
  owner: "acme",
  repo: "widgets",
  number: 42,
};

const failing = summarizePullRequest(
  {
    number: 42,
    url: PR.url,
    title: "Add widgets",
    state: "OPEN",
    mergeable: "CONFLICTING",
    reviewDecision: "CHANGES_REQUESTED",
    headRefName: "feat/widgets",
    baseRefName: "main",
    comments: [{ body: "one" }],
    reviews: [],
    statusCheckRollup: [
      { __typename: "CheckRun", name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
      { __typename: "CheckRun", name: "unit tests", status: "COMPLETED", conclusion: "FAILURE" },
    ],
  },
  PR,
  Date.now(),
)!;

const render = (result: Parameters<typeof PullRequestDetails>[0]["result"]) =>
  renderToStaticMarkup(
    <PullRequestDetails
      taskId="task-1"
      pr={PR}
      result={result}
      loading={false}
      onRefresh={() => undefined}
      onClose={() => undefined}
    />,
  );

afterEach(() => vi.unstubAllGlobals());

describe("pull request chips", () => {
  it("describes checks briefly", () => {
    expect(describeChecks({ passed: 3, failed: 1, pending: 2, failingNames: [] })).toBe(
      "3 passed, 1 failing, 2 running",
    );
    expect(describeChecks({ passed: 0, failed: 0, pending: 0, failingNames: [] })).toBe(
      "No checks",
    );
  });

  it("merges the session's list with live ones, each once", () => {
    const other = { ...PR, url: "https://github.com/acme/widgets/pull/43", number: 43 };
    const upper = { ...PR, url: PR.url.replace("acme", "ACME") };
    expect(mergePullRequestLists([PR], [upper, other]).map((ref) => ref.number)).toEqual([42, 43]);
  });

  it("shows what blocks the merge and the Repair choices that fit", () => {
    vi.stubGlobal("window", { electronAPI: { sendMessage: vi.fn() } });
    const html = render({ ok: true, status: failing });
    expect(html).toContain("Add widgets");
    expect(html).toContain("feat/widgets → main");
    expect(html).toContain("1 passed, 1 failing");
    expect(html).toContain("Failing: unit tests");
    expect(html).toContain("Changes requested");
    expect(html).toContain("Has merge conflicts");
    expect(html).toContain("Fix failing checks");
    expect(html).toContain("Address review comments");
    expect(html).toContain("Update with the base branch");
    expect(html).toContain("Open on GitHub");
  });

  it("hides Repair where messages can't be sent, and explains a status it couldn't read", () => {
    vi.stubGlobal("window", { electronAPI: {} });
    expect(render({ ok: true, status: failing })).not.toContain("Fix failing checks");
    const html = render({
      ok: false,
      reason: "gh_signed_out",
      message: "Sign in to GitHub with `gh auth login`.",
    });
    expect(html).toContain("Sign in to GitHub");
    expect(html).toContain("Refresh");
  });
});
