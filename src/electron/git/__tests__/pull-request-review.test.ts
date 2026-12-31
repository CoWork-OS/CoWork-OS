import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequestReview } from "../../../shared/pull-request-review";
import { PullRequestReviewService } from "../pull-request-review";
import type { RunGh } from "../pull-request-status";

const log = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));
vi.mock("../../utils/logger", () => ({ createLogger: () => log }));

const PR = {
  owner: "acme",
  repo: "widgets",
  number: 7,
  url: "https://github.com/acme/widgets/pull/7",
};
const HEAD = "a".repeat(40);
const NEWER = "b".repeat(40);
const SECRET = "Our plan nobody else knows";

type Json = Record<string, unknown>;
type Answer = { code: number; stdout: string; stderr: string; missing?: boolean };
const ok = (body: unknown): Answer => ({ code: 0, stderr: "", stdout: JSON.stringify(body) });
const DOWN: Answer = { code: 1, stdout: "", stderr: "connection reset" };
const refused = (message: string): Answer => ({
  code: 1,
  stderr: `gh: ${message}`,
  stdout: JSON.stringify({ data: {}, errors: [{ message }] }),
});

/** A small GitHub with one pull request. `send` decides what happens to something sent. */
function github() {
  const server = {
    pr: {
      id: "PR_1",
      number: 7,
      url: PR.url,
      title: "Add widgets",
      state: "OPEN",
      headRefOid: HEAD,
      headRefName: "widgets",
      baseRefName: "main",
      changedFiles: 1,
      viewerDidAuthor: false,
      author: { login: "sam", __typename: "User" },
      reviews: { nodes: [] as Json[] },
      unfinished: { totalCount: 0 },
      reviewThreads: {
        nodes: [
          {
            id: "T1",
            path: "a.ts",
            line: 2,
            diffSide: "RIGHT",
            viewerCanReply: true,
            viewerCanResolve: true,
            isResolved: false,
            comments: { nodes: [{ id: "n1", body: "Why?", author: { login: "kim" } }] as Json[] },
          },
          {
            id: "T2",
            path: "a.ts",
            viewerCanReply: false,
            viewerCanResolve: false,
            comments: { nodes: [{ id: "n2", body: "Locked", author: { login: "kim" } }] },
          },
        ],
      },
    },
    fileHead: HEAD,
    patch: "@@ -1,2 +1,2 @@\n one\n-two\n+2",
    down: false,
    sent: [] as Array<{ query: string; input: Json }>,
    send: (_input: Json, apply: () => Answer): Answer => apply(),
  };
  const apply = (query: string, input: Json): Answer => {
    const { pr } = server;
    if (query.includes("addPullRequestReview(")) {
      const states: Record<string, string> = { APPROVE: "APPROVED", COMMENT: "COMMENTED" };
      pr.reviews.nodes.push({
        id: `r${pr.reviews.nodes.length + 1}`,
        state: states[String(input.event)] ?? "CHANGES_REQUESTED",
        viewerDidAuthor: true,
        commit: { oid: input.commitOID },
        body: input.body ?? "",
        comments: {
          totalCount: ((input.threads as Json[]) ?? []).length,
          nodes: ((input.threads as Json[]) ?? []).slice(0, 1).map(({ body }) => ({ body })),
        },
      });
      return ok({ data: { addPullRequestReview: { pullRequestReview: { id: "r" } } } });
    }
    const [thread] = pr.reviewThreads.nodes;
    if (query.includes("addPullRequestReviewThreadReply(")) {
      const comment = { id: "new", body: input.body, viewerDidAuthor: true };
      thread.comments.nodes.push(comment);
      return ok({ data: { addPullRequestReviewThreadReply: { comment } } });
    }
    thread.isResolved =
      query.includes("{resolveReviewThread") || /\bresolveReviewThread/.test(query);
    return ok({
      data: {
        resolveReviewThread: { thread: { id: "T1" } },
        unresolveReviewThread: { thread: {} },
      },
    });
  };
  const run = vi.fn<RunGh>(async (args, options) => {
    if (server.down) return DOWN;
    if (!options?.input)
      return ok([
        {
          filename: "a.ts",
          status: "modified",
          additions: 1,
          deletions: 1,
          patch: server.patch,
          contents_url: `https://api.github.com/x?ref=${server.fileHead}`,
        },
      ]);
    const { query, variables } = JSON.parse(options.input) as { query: string; variables: Json };
    if (query.startsWith("mutation")) {
      const input = variables.input as Json;
      server.sent.push({ query, input });
      return server.send(input, () => apply(query, input));
    }
    if (query.includes("node(id")) return ok({ data: { node: server.pr.reviewThreads.nodes[0] } });
    return ok({ data: { repository: { pullRequest: server.pr } } });
  });
  const service = new PullRequestReviewService({ run, wait: async () => undefined });
  const open = async () => {
    expect((await service.read(PR)).ok).toBe(true);
    expect((await service.files(PR, HEAD)).ok).toBe(true);
  };
  return { server, run, service, open };
}

const review = (more: Partial<PullRequestReview> = {}): PullRequestReview => ({
  headSha: HEAD,
  event: "COMMENT",
  body: SECRET,
  comments: [{ path: "a.ts", side: "LEFT", line: 2, body: "Keep it" }],
  ...more,
});

beforeEach(() => vi.clearAllMocks());

describe("reading", () => {
  it("shows files and page of one commit, and reads both again when a newer one arrives", async () => {
    const { server, service } = github();
    await service.read(PR);
    server.fileHead = NEWER;
    server.pr.headRefOid = NEWER;
    expect(await service.files(PR, HEAD)).toMatchObject({
      ok: true,
      files: { headSha: NEWER },
      page: { headSha: NEWER },
    });
    // What the window asks for must be what was read last.
    expect(await service.files(PR, HEAD)).toMatchObject({ ok: false, reason: "refused" });
    server.fileHead = "c".repeat(40);
    expect(await service.files(PR, NEWER)).toMatchObject({ ok: false, reason: "newer_commit" });
  });

  it("says in a sentence why nothing could be read", async () => {
    for (const [answer, reason] of [
      [{ code: 1, stdout: "", stderr: "", missing: true }, "gh_missing"],
      [{ code: 4, stdout: "", stderr: "run: gh auth login" }, "gh_signed_out"],
      [refused("Could not resolve to a PullRequest"), "not_found"],
      [DOWN, "failed"],
    ] as const) {
      const service = new PullRequestReviewService({ run: async () => answer });
      expect(await service.read(PR)).toMatchObject({ ok: false, reason });
    }
  });
});

describe("sending a review", () => {
  it("sends everything in one request on standard input, and logs none of it", async () => {
    const { server, run, service, open } = github();
    await open();
    expect(await service.submit(PR, review())).toEqual({ ok: true });
    expect(server.sent.map(({ input }) => input)).toEqual([
      {
        pullRequestId: "PR_1",
        commitOID: HEAD,
        event: "COMMENT",
        body: SECRET,
        threads: [{ path: "a.ts", side: "LEFT", line: 2, body: "Keep it" }],
      },
    ]);
    expect(JSON.stringify(run.mock.calls.map(([args]) => args))).not.toContain(SECRET);
    server.send = () => refused("Something new");
    await service.submit(PR, review());
    expect(JSON.stringify(Object.values(log).flatMap((one) => one.mock.calls))).toMatch(
      /acme\/widgets#7/,
    );
    expect(JSON.stringify(Object.values(log).flatMap((one) => one.mock.calls))).not.toContain(
      SECRET,
    );
  });

  it("sends nothing about a commit nobody read", async () => {
    const { server, service, open } = github();
    expect(await service.submit(PR, review())).toMatchObject({ reason: "refused" });
    await open();
    expect(await service.submit(PR, review({ headSha: NEWER }))).toMatchObject({
      reason: "newer_commit",
    });
    server.pr.headRefOid = NEWER;
    expect(await service.submit(PR, review())).toMatchObject({ reason: "newer_commit" });
    expect(server.sent).toEqual([]);
  });

  it.each([
    ["another file", { path: "b.ts" }],
    ["a line outside the changes", { line: 9 }],
    ["the wrong side", { side: "RIGHT" as const, line: 3 }],
  ])("refuses a comment on %s", async (_, more) => {
    const { server, service, open } = github();
    await open();
    const [comment] = review().comments;
    expect(await service.submit(PR, review({ comments: [{ ...comment, ...more }] }))).toMatchObject(
      {
        reason: "refused",
        message: expect.stringContaining("isn't in the changes"),
      },
    );
    expect(server.sent).toEqual([]);
  });

  it("takes GitHub's word for what may be decided, not the window's", async () => {
    const { server, service, open } = github();
    await open();
    server.pr.state = "MERGED";
    expect(await service.submit(PR, review({ event: "APPROVE" }))).toMatchObject({
      reason: "refused",
      message: expect.stringContaining("merged"),
    });
    server.pr.state = "OPEN";
    server.pr.unfinished.totalCount = 1;
    expect(await service.submit(PR, review())).toMatchObject({
      message: expect.stringContaining("unfinished review"),
    });
    server.pr.unfinished.totalCount = 0;
    server.pr.viewerDidAuthor = true;
    await service.read(PR);
    expect(await service.submit(PR, review({ event: "APPROVE" }))).toMatchObject({
      message: expect.stringContaining("You opened"),
    });
    expect(server.sent).toEqual([]);
  });

  it("sends one at a time", async () => {
    const { server, service, open } = github();
    await open();
    const [first, second] = await Promise.all([
      service.submit(PR, review()),
      service.submit(PR, review()),
    ]);
    expect(first).toEqual({ ok: true });
    expect(second).toMatchObject({ reason: "refused" });
    expect(server.sent).toHaveLength(1);
  });

  it("looks on GitHub before it says that an unclear answer was a failure", async () => {
    const { server, service, open } = github();
    await open();
    server.send = (_, apply) => {
      apply();
      return DOWN;
    };
    expect(await service.submit(PR, review())).toEqual({ ok: true });
    server.send = () => DOWN;
    expect(await service.submit(PR, review())).toMatchObject({
      reason: "failed",
      message: expect.stringContaining("Nothing was sent"),
    });
  });

  it("doesn't post it twice after GitHub stopped answering", async () => {
    const { server, service, open } = github();
    await open();
    server.send = (_, apply) => {
      apply();
      server.down = true;
      return DOWN;
    };
    expect(await service.submit(PR, review())).toMatchObject({ reason: "unclear" });
    server.down = false;
    expect(await service.submit(PR, review())).toMatchObject({ ok: true });
    expect(server.sent).toHaveLength(1);
  });

  it("doesn't post a review twice that arrived long after GitHub was asked for it", async () => {
    const { server, service, open } = github();
    await open();
    let late = () => {};
    server.send = (_input, apply) => {
      late = () => void apply();
      return DOWN;
    };
    expect(await service.submit(PR, review())).toMatchObject({ ok: false, reason: "failed" });
    late();
    expect(await service.submit(PR, review())).toMatchObject({
      ok: true,
      note: expect.stringContaining("already"),
    });
    expect(server.sent).toHaveLength(1);
  });

  it("doesn't take a reply for the review that never arrived", async () => {
    const { server, service, open } = github();
    await open();
    server.send = () => DOWN;
    const only = review({ body: "" });
    expect(await service.submit(PR, only)).toMatchObject({ ok: false, reason: "failed" });
    // What GitHub keeps for a reply: a review with one comment and no text.
    server.pr.reviews.nodes.push({
      id: "reply",
      state: "COMMENTED",
      body: "",
      viewerDidAuthor: true,
      commit: { oid: HEAD },
      comments: { totalCount: 1, nodes: [{ body: "Good point" }] },
    });
    server.send = (_input, apply) => apply();
    expect(await service.submit(PR, only)).toEqual({ ok: true });
    expect(server.sent).toHaveLength(2);
  });

  it("passes on why GitHub refused, at once", async () => {
    const { server, service, open } = github();
    await open();
    server.send = () => refused("Comments are locked");
    expect(await service.submit(PR, review())).toMatchObject({
      reason: "refused",
      message: "GitHub refused it: Comments are locked",
    });
    expect(server.sent).toHaveLength(1);
  });
});

describe("line conversations", () => {
  it("replies and resolves only in those that were read and allow it", async () => {
    const { server, service } = github();
    expect(await service.reply(PR, "T1", "Hi")).toMatchObject({ reason: "refused" });
    await service.read(PR);
    for (const id of ["T2", "T9"]) {
      expect(await service.reply(PR, id, "Hi")).toMatchObject({ reason: "refused" });
      expect(await service.resolve(PR, id, true)).toMatchObject({ reason: "refused" });
    }
    expect(await service.resolve(PR, "T1", false)).toMatchObject({ reason: "refused" });
    expect(server.sent).toEqual([]);
    expect(await service.reply(PR, "T1", "Hi")).toEqual({ ok: true });
    expect(await service.resolve(PR, "T1", true)).toEqual({ ok: true });
    expect(server.sent.map(({ input }) => input)).toEqual([
      { pullRequestReviewThreadId: "T1", body: "Hi" },
      { threadId: "T1" },
    ]);
  });

  it("doesn't send a reply twice that arrived late, also when the page shows it by then", async () => {
    const { server, service, open } = github();
    await open();
    let late = () => {};
    server.send = (_input, apply) => {
      late = () => void apply();
      return DOWN;
    };
    expect(await service.reply(PR, "T1", "Hi")).toMatchObject({ ok: false, reason: "failed" });
    late();
    await service.read(PR);
    expect(await service.reply(PR, "T1", "Hi")).toMatchObject({ ok: true });
    expect(server.sent).toHaveLength(1);
  });

  it("finds a reply that arrived without an answer, and doesn't send it again", async () => {
    const { server, service } = github();
    await service.read(PR);
    server.send = (_, apply) => {
      apply();
      server.down = true;
      return DOWN;
    };
    expect(await service.reply(PR, "T1", "Hi")).toMatchObject({ reason: "unclear" });
    server.down = false;
    expect(await service.reply(PR, "T1", "Hi")).toMatchObject({ ok: true });
    expect(server.sent).toHaveLength(1);
  });
});
