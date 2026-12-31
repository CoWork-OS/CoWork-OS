import { describe, expect, it } from "vitest";
import {
  gitLabPosition,
  readGitLabAnswer,
  readMergeRequestFiles,
  readMergeRequestPage,
} from "../gitlab-merge-request";
import { gitHubItemKey, gitHubStartMessage } from "../github-work";
import {
  parsePullRequestUrl,
  pullRequestsOpenedIn,
  type PullRequestRef,
} from "../pull-request-follow-up";
import { watchMessage } from "../pull-request-watch";
import { parseRuntimeNoticeMessage } from "../runtime-notice-message";

const PR: PullRequestRef = {
  url: "https://gitlab.com/acme/tools/widgets/-/merge_requests/7",
  host: "gitlab",
  owner: "acme/tools",
  repo: "widgets",
  number: 7,
};
const HEAD = "a".repeat(40);
const refs = { baseSha: "b".repeat(40), startSha: "c".repeat(40), headSha: HEAD };
const user = (username: string) => ({ username, bot: false });
const job = (name: string, status: string, allowFailure = false) => ({
  name,
  status,
  allowFailure,
  webPath: `/acme/tools/widgets/-/jobs/${name.length}`,
});
const pipeline = (jobs: unknown[], more = {}) => ({
  headPipeline: {
    sha: HEAD,
    status: "SUCCESS",
    path: "/acme/tools/widgets/-/pipelines/1",
    jobs: { count: jobs.length, pageInfo: { hasNextPage: false }, nodes: jobs },
    ...more,
  },
});
const note = (id: string, author: string, body: string, more = {}) => ({
  id: `gid://gitlab/Note/${id}`,
  body,
  system: false,
  url: `${PR.url}#note_${id}`,
  createdAt: `2026-12-30T10:00:0${id.slice(-1)}Z`,
  author: user(author),
  maxAccessLevelOfAuthor: null,
  position: null,
  ...more,
});
const discussion = (id: string, notes: unknown[], more = {}) => ({
  id: `gid://gitlab/Discussion/${id}`,
  resolvable: false,
  resolved: false,
  userPermissions: { resolveNote: true },
  notes: { nodes: notes },
  ...more,
});

const answer = (body: Record<string, unknown> = {}, account: string | null = "me") => ({
  data: {
    currentUser: account && { username: account },
    project: {
      mergeRequest: {
        iid: "7",
        title: "Add widgets",
        description: "Why",
        state: "opened",
        draft: false,
        createdAt: "2026-12-30T09:00:00Z",
        author: user("sam"),
        userPermissions: { createNote: true },
        sourceBranch: "widgets",
        targetBranch: "main",
        sourceProjectId: 1,
        targetProjectId: 1,
        diffHeadSha: HEAD,
        diffRefs: refs,
        diffStatsSummary: { additions: 3, deletions: 1, fileCount: 2 },
        detailedMergeStatus: "MERGEABLE",
        conflicts: false,
        mergeabilityChecks: [],
        approvalsLeft: 0,
        userNotesCount: 0,
        approvedBy: { nodes: [] },
        reviewers: { nodes: [] },
        headPipeline: null,
        discussions: { nodes: [] },
        ...body,
      },
    },
  },
});
const read = (body: Record<string, unknown> = {}) => readMergeRequestPage(answer(body), PR, 5)!;
const blockers = (body: Record<string, unknown>) => read(body).status.blockers;

describe("addresses of merge requests", () => {
  it("reads only merge requests on gitlab.com, in groups of any depth", () => {
    expect(parsePullRequestUrl(PR.url)).toEqual(PR);
    expect(parsePullRequestUrl("https://gitlab.com/acme/widgets/-/merge_requests/1")?.owner).toBe(
      "acme",
    );
    for (const url of [
      "http://gitlab.com/acme/widgets/-/merge_requests/1",
      "https://gitlab.com.evil.example/acme/widgets/-/merge_requests/1",
      "https://gitlab.example.com/acme/widgets/-/merge_requests/1",
      "https://gitlab.com/widgets/-/merge_requests/1",
      "https://gitlab.com/acme/../x/-/merge_requests/1",
      "https://gitlab.com/acme/widgets/-/issues/1",
      `${PR.url}/diffs`,
      "https://github.com/acme/widgets/-/merge_requests/1",
    ])
      expect(parsePullRequestUrl(url), url).toBeNull();
  });

  it("tells one repository on two hosts apart", () => {
    const on = { kind: "pull_request" as const, owner: "a", repo: "b", number: 1 };
    expect(gitHubItemKey(on)).not.toBe(gitHubItemKey({ ...on, host: "gitlab" }));
  });
});

describe("the status of a merge request", () => {
  it("is ready when nothing is in the way", () => {
    const { status } = read(pipeline([job("unit", "SUCCESS")]));
    expect(status).toMatchObject({
      host: "gitlab",
      state: "open",
      headSha: HEAD,
      blockers: [],
      mergeKnown: true,
      rollupComplete: true,
      successfulChecks: ["unit"],
    });
  });

  it("says what stands in the way", () => {
    for (const [status, blocker] of [
      ["CONFLICT", "conflicts"],
      ["NEED_REBASE", "behind"],
      ["DISCUSSIONS_NOT_RESOLVED", "unresolved_threads"],
      ["NOT_APPROVED", "review_required"],
      ["REQUESTED_CHANGES", "changes_requested"],
      ["CI_STILL_RUNNING", "pending_checks"],
      ["CI_MUST_PASS", "pending_checks"],
      ["JIRA_ASSOCIATION", "project_rule"],
      ["SOMETHING_NEW", "project_rule"],
    ])
      expect(blockers({ detailedMergeStatus: status }), status).toEqual([blocker]);
    expect(blockers({ draft: true, detailedMergeStatus: "DRAFT_STATUS" })).toEqual(["draft"]);
    // GitLab names one reason; the others come from its list.
    expect(
      blockers({
        detailedMergeStatus: "NOT_APPROVED",
        mergeabilityChecks: [
          { identifier: "CONFLICT", status: "FAILED" },
          { identifier: "LOCKED_PATHS", status: "SUCCESS" },
        ],
      }),
    ).toEqual(["conflicts", "review_required"]);
    expect(blockers({ state: "merged", detailedMergeStatus: "NOT_OPEN" })).toEqual([]);
  });

  it("is not known while GitLab works it out", () => {
    for (const detailedMergeStatus of ["UNCHECKED", "CHECKING", "PREPARING", "APPROVALS_SYNCING"])
      expect(read({ detailedMergeStatus }).status).toMatchObject({
        mergeKnown: false,
        blockers: [],
      });
    expect(read({ state: "locked" }).status.mergeKnown).toBe(false);
  });

  it("counts jobs the way they hold a merge back", () => {
    const { status, checks } = read(
      pipeline([
        job("unit", "SUCCESS"),
        job("flaky", "FAILED", true),
        job("deploy", "MANUAL", true),
        job("approve", "MANUAL"),
        job("lint", "FAILED"),
        job("old", "SKIPPED"),
      ]),
    );
    expect(checks.map(({ name, outcome }) => `${name} ${outcome}`)).toEqual([
      "lint failed",
      "approve pending",
      "unit passed",
      "flaky passed",
      "old passed",
    ]);
    expect(checks[0].url).toBe("https://gitlab.com/acme/tools/widgets/-/jobs/4");
    expect(status.successfulChecks).toEqual(["unit"]);
    expect(status.blockers).toEqual(["failing_checks"]);
  });

  it("believes a pipeline that failed without a failed job, and none of another commit", () => {
    expect(read(pipeline([job("unit", "SUCCESS")], { status: "FAILED" })).checks[0]).toMatchObject({
      name: "Pipeline",
      outcome: "failed",
    });
    const other = { sha: "d".repeat(40) };
    expect(read(pipeline([job("unit", "SUCCESS")], other)).checks).toEqual([]);
    const merged = { ...other, mergeRequestEventType: "MERGED_RESULT" };
    expect(read(pipeline([job("unit", "SUCCESS")], merged)).checks).toHaveLength(1);
  });

  it("separates people of the project from strangers, and leaves out the author and me", () => {
    const { feedback } = read({
      discussions: {
        nodes: [
          discussion("d1", [note("1", "kim", "Hm", { maxAccessLevelOfAuthor: "Developer" })]),
          discussion("d2", [note("2", "guest", "Hm", { maxAccessLevelOfAuthor: "Reporter" })]),
          discussion("d3", [note("3", "sam", "Hm", { maxAccessLevelOfAuthor: "Owner" })]),
          discussion("d4", [note("4", "me", "Hm", { maxAccessLevelOfAuthor: "Owner" })]),
        ],
      },
    }).status;
    expect(feedback).toEqual({
      trustedAt: Date.parse("2026-12-30T10:00:01Z"),
      outsideAt: Date.parse("2026-12-30T10:00:02Z"),
    });
  });
});

describe("the page of a merge request", () => {
  const position = {
    diffRefs: refs,
    filePath: "a.ts",
    oldLine: null,
    newLine: 3,
    positionType: "text",
  };

  it("turns discussions into threads, comments and decisions", () => {
    const system = (id: string, body: string) => note(id, "kim", body, { system: true });
    const { entries, leftOut } = read({
      userNotesCount: 6,
      discussions: {
        nodes: [
          discussion("d1", [note("1", "kim", "Nice")]),
          discussion("d2", [system("2", "added 1 commit")]),
          discussion("d3", [system("3", "approved this merge request")]),
          discussion(
            "d4",
            [
              note("4", "kim", "Why?", { position }),
              system("5", "changed this line in version 2"),
              note("6", "me", "Because"),
            ],
            {
              resolvable: true,
              truncatedDiffLines: [
                { text: " same", oldLine: 2, newLine: 2 },
                { text: "+added", oldLine: null, newLine: 3 },
              ],
            },
          ),
          discussion("d5", [note("7", "kim", "In general")], { resolvable: true, resolved: true }),
        ],
      },
    });
    expect(entries.map(({ kind }) => kind)).toEqual(["comment", "review", "thread", "thread"]);
    expect(entries[1]).toMatchObject({ outcome: "approved", note: { author: "kim", body: "" } });
    expect(entries[2]).toMatchObject({
      thread: {
        id: "d4",
        path: "a.ts",
        line: 3,
        side: "RIGHT",
        canReply: true,
        canResolve: true,
        canReopen: false,
        outdated: false,
        notes: [{ body: "Why?" }, { body: "Because", mine: true }],
      },
    });
    const { thread } = entries[2] as Extract<(typeof entries)[number], { kind: "thread" }>;
    expect(thread.excerpt).toContain("+added");
    expect(entries[3]).toMatchObject({ thread: { path: "", canResolve: false, canReopen: true } });
    expect(leftOut.entries).toBe(2);
  });

  it("puts a comment from an older version on no line", () => {
    const old = { ...position, diffRefs: { ...refs, headSha: "e".repeat(40) } };
    const [entry] = read({
      discussions: {
        nodes: [
          discussion("d1", [note("1", "kim", "Why?", { position: old })], { resolvable: true }),
        ],
      },
    }).entries;
    expect(entry).toMatchObject({ thread: { outdated: true, path: "a.ts" } });
    expect(entry).not.toHaveProperty("thread.line");
  });

  it("knows my own, and one from a fork", () => {
    const mine = read({
      author: user("me"),
      sourceProjectId: 2,
      sourceProject: { fullPath: "me/forks/widgets" },
    });
    expect(mine).toMatchObject({ mine: true, headOwner: "me/forks", account: "me" });
    expect(read({ sourceProjectId: 2, sourceProject: null }).headOwner).toBe("fork");
  });

  it("takes no other merge request for this one", () => {
    expect(readMergeRequestPage(answer({ iid: "8" }), PR, 5)).toBeNull();
    expect(readMergeRequestPage({ data: { project: null } }, PR, 5)).toBeNull();
    expect(readMergeRequestPage(null, PR, 5)).toBeNull();
  });
});

describe("the files of a merge request", () => {
  const files = readMergeRequestFiles([
    [
      { new_path: "a.ts", old_path: "a.ts", diff: "@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n" },
      { new_path: "new.ts", old_path: "old.ts", renamed_file: true, diff: "" },
      { new_path: "big.ts", old_path: "big.ts", new_file: true, diff: "", too_large: true },
    ],
  ])!;

  it("counts the lines and marks what isn't shown", () => {
    expect(files[0]).toMatchObject({ status: "modified", additions: 1, deletions: 1 });
    expect(files[1]).toMatchObject({ status: "renamed", before: "old.ts" });
    expect(files[2].status).toBe("added");
    expect(files[2]).not.toHaveProperty("patch");
    expect(readMergeRequestFiles([undefined])).toBeNull();
  });

  it("names a line the way GitLab does", () => {
    const at = (side: "LEFT" | "RIGHT", line: number) => {
      const found = gitLabPosition(files[0], { side, line }, refs);
      return found && [found.old_line, found.new_line];
    };
    expect(at("RIGHT", 2)).toEqual([undefined, 2]);
    expect(at("LEFT", 2)).toEqual([2, undefined]);
    expect(at("RIGHT", 3)).toEqual([3, 3]);
    expect(at("RIGHT", 9)).toBeUndefined();
    expect(gitLabPosition(files[2], { side: "RIGHT", line: 1 }, refs)).toBeUndefined();
  });
});

describe("the open merge requests of a project", () => {
  const one = (iid: number, body = {}) => ({
    iid: String(iid),
    title: `Change ${iid}`,
    updatedAt: "2026-12-30T10:00:00Z",
    sourceBranch: `branch-${iid}`,
    sourceProjectId: 1,
    targetProjectId: 1,
    author: user("sam"),
    assignees: { nodes: [] },
    reviewers: { nodes: [] },
    ...body,
  });
  const asked = (reviewState: string) => ({
    reviewers: { nodes: [{ username: "me", mergeRequestInteraction: { reviewState } }] },
  });
  const list = (nodes: unknown[], count = nodes.length) =>
    readGitLabAnswer(
      {
        data: {
          currentUser: { username: "me" },
          project: { mergeRequests: { count, nodes } },
        },
      },
      { owner: "acme/tools", repo: "widgets" },
    )!;

  it("says what waits for the person", () => {
    const mine = { author: user("me"), assignees: { nodes: [user("me")] } };
    const { items, openPullRequests, openIssues } = list(
      [
        one(1, asked("UNREVIEWED")),
        one(2, asked("APPROVED")),
        one(3, { ...mine, headPipeline: { status: "FAILED" } }),
        one(4, mine),
        one(5, { assignees: { nodes: [user("me")] }, sourceProjectId: 9 }),
      ],
      60,
    );
    expect(items.map((item) => item.forYou)).toEqual([
      "review_requested",
      undefined,
      "needs_work",
      undefined,
      "assigned",
    ]);
    expect(items[0]).toMatchObject({ host: "gitlab", number: 1, branch: "branch-1" });
    expect(items[4]).not.toHaveProperty("branch");
    expect([openPullRequests, openIssues]).toEqual([60, 0]);
    expect(gitHubStartMessage(items[0])).toContain("glab");
    expect(gitHubStartMessage(items[0])).not.toMatch(/GitHub|\bgh\b/);
  });
});

describe("a session and its merge request", () => {
  it("finds the one it opened, in what `glab` and `git push` print", () => {
    const ran = (command: string, stdout: string) =>
      pullRequestsOpenedIn([
        { type: "tool_call", payload: { tool: "run_command", toolUseId: "1", input: { command } } },
        {
          type: "tool_result",
          payload: {
            tool: "run_command",
            toolUseId: "1",
            result: { command, stdout, stderr: "", exitCode: 0 },
          },
        },
      ]);
    expect(ran("glab mr create --fill", `${PR.url}\n`)).toEqual([PR]);
    expect(ran("git push -o merge_request.create", `remote: ${PR.url}\n`)).toEqual([PR]);
    expect(ran("glab mr view 7", `${PR.url}\n`)).toEqual([]);
  });

  it("asks it in GitLab's words, and reads the message back", () => {
    const message = watchMessage(PR, ["failing_checks", "review_comments"]);
    expect(message).toContain("Merge request !7 needs work");
    expect(message).toContain("Developer role");
    expect(message).not.toMatch(/GitHub|pull request #/);
    expect(parseRuntimeNoticeMessage(message)?.summary).toMatch(/^Merge request !7: /);
  });
});
