import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PullRequestRef } from "../../../shared/pull-request-follow-up";
import type { PullRequestReview } from "../../../shared/pull-request-review";
import { GitLabReviewService } from "../gitlab-review";
import type { HostCliOutput, RunHostCli } from "../host-cli";

vi.mock("../../utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const PR: PullRequestRef = {
  url: "https://gitlab.com/acme/widgets/-/merge_requests/7",
  host: "gitlab",
  owner: "acme",
  repo: "widgets",
  number: 7,
};
const HEAD = "a".repeat(40);
const NEXT = "d".repeat(40);
const BASE = "b".repeat(40);
const START = "c".repeat(40);
const TIMEOUT: HostCliOutput = { code: null, stdout: "", stderr: "context deadline exceeded" };
const refuse = (message: string, status = 400): HostCliOutput => ({
  code: 1,
  stdout: JSON.stringify({ message }),
  stderr: `glab: ${message} (HTTP ${status})`,
});

/** A GitLab with one merge request that remembers what it was sent. */
function gitLab() {
  const server = {
    account: "me",
    head: HEAD,
    state: "opened",
    drafts: [] as { id: number; note: string }[],
    notes: [] as { id: string; body: string; author: { username: string } }[],
    approved: [] as string[],
    reviewState: "UNREVIEWED",
    resolved: false,
    sent: [] as string[],
    bodies: [] as Record<string, unknown>[],
    /** Answers one kind of request itself; the others go on as usual. */
    instead: undefined as ((what: string) => HostCliOutput | undefined) | undefined,
  };
  let last = 100;
  const add = (body: string) =>
    server.notes.push({
      id: `gid://gitlab/Note/${++last}`,
      body,
      author: { username: server.account },
    });
  const publish = (body: Record<string, unknown>) => {
    for (const id of body.ids as number[]) {
      const draft = server.drafts.find((one) => one.id === id)!;
      server.drafts = server.drafts.filter((one) => one !== draft);
      add(draft.note);
    }
    if (body.note) add(String(body.note));
    if (body.reviewer_state === "requested_changes") server.reviewState = "REQUESTED_CHANGES";
  };
  const answer = (method: string, at: string, body: Record<string, unknown>): unknown => {
    if (at === "graphql")
      return {
        data: {
          currentUser: { username: server.account },
          project: {
            mergeRequest: {
              iid: "7",
              state: server.state,
              title: "Add widgets",
              author: { username: "sam" },
              userPermissions: { createNote: true },
              sourceBranch: "widgets",
              diffHeadSha: server.head,
              diffRefs: { baseSha: BASE, startSha: START, headSha: server.head },
              diffStatsSummary: { fileCount: 1 },
              detailedMergeStatus: "MERGEABLE",
              approvedBy: { nodes: server.approved.map((username) => ({ username })) },
              reviewers: {
                nodes: [
                  {
                    username: server.account,
                    mergeRequestInteraction: { reviewState: server.reviewState },
                  },
                ],
              },
              notes: { nodes: server.notes },
              discussions: {
                nodes: [
                  {
                    id: "gid://gitlab/Discussion/abc1",
                    resolvable: true,
                    resolved: server.resolved,
                    userPermissions: { resolveNote: true },
                    notes: {
                      nodes: [
                        { id: "gid://gitlab/Note/1", body: "Why?", author: { username: "kim" } },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      };
    if (at.startsWith("/diffs"))
      return [{ old_path: "a.ts", new_path: "a.ts", diff: "@@ -1,2 +1,2 @@\n one\n-two\n+2\n" }];
    if (at.startsWith("/draft_notes?")) return server.drafts;
    if (at === "/draft_notes") {
      const draft = { id: ++last, note: String(body.note) };
      server.drafts.push(draft);
      return draft;
    }
    if (at === "/draft_notes/bulk_publish") return void publish(body);
    if (method === "DELETE")
      return void (server.drafts = server.drafts.filter(({ id }) => !at.endsWith(`/${id}`)));
    if (at === "/approve") return void server.approved.push(server.account);
    if (at.endsWith("/notes")) return void add(String(body.body));
    if (at.startsWith("/discussions/")) return void (server.resolved = body.resolved === true);
    throw new Error(`Unexpected request ${method} ${at}`);
  };
  const run: RunHostCli = async (args, options) => {
    const method = args[args.indexOf("-X") + 1];
    const at = args.find((arg) => arg === "graphql" || arg.startsWith("projects/"))!;
    const short = at.replace(/^projects\/acme%2Fwidgets\/merge_requests\/7/, "");
    const what = `${method} ${short}`;
    const body = JSON.parse(options?.input ?? "{}") as Record<string, unknown>;
    if (method !== "GET" && short !== "graphql") {
      server.sent.push(what);
      server.bodies.push(body);
    }
    const other = server.instead?.(what);
    if (other) return other;
    const data = answer(method, short, body);
    return { code: 0, stdout: data === undefined ? "" : JSON.stringify(data), stderr: "" };
  };
  return { server, run, publish };
}

let gl: ReturnType<typeof gitLab>;
let service: GitLabReviewService;
const review = (more: Partial<PullRequestReview> = {}): PullRequestReview => ({
  headSha: HEAD,
  event: "COMMENT",
  body: "In short",
  comments: [{ path: "a.ts", side: "RIGHT", line: 2, body: "Two is clearer" }],
  ...more,
});
const submit = (more: Partial<PullRequestReview> = {}, account = "me") =>
  service.submit(PR, review(more), account);
const open = async () => {
  expect((await service.read(PR)).ok).toBe(true);
  expect((await service.files(PR, HEAD)).ok).toBe(true);
};
const written = () => gl.server.notes.map(({ body }) => body);

beforeEach(async () => {
  gl = gitLab();
  service = new GitLabReviewService({ run: gl.run, wait: async () => undefined });
  await open();
});

describe("sending a review to GitLab", () => {
  it("publishes the comments and the text together, on the lines that were read", async () => {
    const comments: PullRequestReview["comments"] = [
      { path: "a.ts", side: "RIGHT", line: 2, body: "Two is clearer" },
      { path: "a.ts", side: "LEFT", line: 2, body: "Why not?" },
      { path: "a.ts", side: "RIGHT", line: 1, body: "Same" },
    ];
    expect(await submit({ comments })).toEqual({ ok: true });
    expect(gl.server.sent).toEqual([
      ...Array(3).fill("POST /draft_notes"),
      "POST /draft_notes/bulk_publish",
    ]);
    const position = {
      position_type: "text",
      base_sha: BASE,
      start_sha: START,
      head_sha: HEAD,
      old_path: "a.ts",
      new_path: "a.ts",
    };
    expect(gl.server.bodies.slice(0, 3).map((body) => body.position)).toEqual([
      { ...position, new_line: 2 },
      { ...position, old_line: 2 },
      { ...position, old_line: 1, new_line: 1 },
    ]);
    expect(gl.server.bodies[3]).toMatchObject({ note: "In short", reviewer_state: "reviewed" });
    expect(written()).toEqual(["Two is clearer", "Why not?", "Same", "In short"]);
  });

  it("asks for changes, and approves exactly the commit that was read", async () => {
    expect(await submit({ event: "REQUEST_CHANGES" })).toEqual({ ok: true });
    expect(gl.server.reviewState).toBe("REQUESTED_CHANGES");
    gl.server.sent = [];
    gl.server.bodies = [];
    expect(await submit({ event: "APPROVE", body: "", comments: [] })).toEqual({ ok: true });
    expect(gl.server.sent).toEqual(["POST /approve"]);
    expect(gl.server.bodies).toEqual([{ sha: HEAD }]);
  });

  it("sends nothing for a newer commit, another account or an unknown line", async () => {
    expect(await submit({}, "someone")).toMatchObject({ reason: "account_changed" });
    expect(
      await submit({ comments: [{ path: "a.ts", side: "RIGHT", line: 9, body: "?" }] }),
    ).toMatchObject({ reason: "refused" });
    gl.server.head = NEXT;
    expect(await submit()).toMatchObject({ reason: "newer_commit" });
    expect(gl.server.sent).toEqual([]);
  });

  it("leaves a review alone that was begun on GitLab", async () => {
    gl.server.drafts.push({ id: 1, note: "Mine, not done" });
    expect(await submit()).toMatchObject({
      reason: "refused",
      message: expect.stringContaining("unfinished review of this merge request on GitLab"),
    });
    expect(gl.server.sent).toEqual([]);
    expect(gl.server.drafts).toHaveLength(1);
  });

  it("takes its drafts back when GitLab refuses one of them", async () => {
    let made = 0;
    gl.server.instead = (what) =>
      what === "POST /draft_notes" && ++made === 2 ? refuse("Position is invalid") : undefined;
    const comment = review().comments[0];
    const result = await submit({ comments: [comment, { ...comment, body: "Again" }] });
    expect(result).toEqual({
      ok: false,
      reason: "refused",
      message: "GitLab refused it: Position is invalid. Nothing was sent.",
    });
    expect(gl.server.drafts).toEqual([]);
    expect(written()).toEqual([]);
  });

  it("says so when a draft can't be taken back", async () => {
    gl.server.instead = (what) =>
      what === "POST /draft_notes/bulk_publish" || what.startsWith("DELETE")
        ? refuse("Forbidden", 403)
        : undefined;
    const result = await submit();
    expect(result).toHaveProperty("message", expect.stringContaining("still an unfinished review"));
    expect(result).not.toHaveProperty("message", expect.stringContaining("Nothing was sent"));
  });

  it("publishes no comment when it may not approve, or the commit moved on", async () => {
    gl.server.instead = (what) =>
      what === "POST /approve" ? refuse("401 Unauthorized", 401) : undefined;
    expect(await submit({ event: "APPROVE" })).toMatchObject({
      reason: "refused",
      message: "GitLab refused it: me may not approve this merge request. Nothing was sent.",
    });
    gl.server.instead = (what) =>
      what === "POST /approve"
        ? refuse("SHA does not match HEAD of source branch: x", 409)
        : undefined;
    expect(await submit({ event: "APPROVE" })).toMatchObject({ reason: "newer_commit" });
    expect(gl.server.drafts).toEqual([]);
    expect(written()).toEqual([]);
  });

  it("never says that nothing was sent when an approval got no answer", async () => {
    let asked = false;
    gl.server.instead = (what) => {
      if (what === "POST /approve") {
        asked = true;
        gl.server.approved.push("me");
      }
      return asked ? TIMEOUT : undefined;
    };
    const result = await submit({ event: "APPROVE" });
    expect(result).toMatchObject({ reason: "unclear" });
    expect(result).not.toHaveProperty("message", expect.stringContaining("Nothing was sent"));
    expect(written()).toEqual([]);
  });

  it("looks before it says that a review without an answer is lost", async () => {
    gl.server.instead = (what) => {
      if (what !== "POST /draft_notes/bulk_publish") return undefined;
      gl.publish({ ids: gl.server.drafts.map(({ id }) => id), note: "In short" });
      return TIMEOUT;
    };
    expect(await submit()).toEqual({ ok: true });
    expect(written()).toHaveLength(2);
  });

  it("doesn't send a review twice when nobody could tell whether it arrived", async () => {
    gl.server.instead = (what) => {
      if (what === "POST /draft_notes/bulk_publish")
        gl.publish({ ids: gl.server.drafts.map(({ id }) => id), note: "In short" });
      return gl.server.notes.length ? TIMEOUT : undefined;
    };
    expect(await submit()).toMatchObject({ reason: "unclear" });
    gl.server.instead = undefined;
    gl.server.sent = [];
    expect(await submit()).toMatchObject({ ok: true, note: expect.stringContaining("already") });
    expect(gl.server.sent).toEqual([]);
    expect(written()).toHaveLength(2);
  });

  it("says when GitLab published without the request for changes", async () => {
    gl.server.instead = (what) => {
      if (what !== "POST /draft_notes/bulk_publish") return undefined;
      gl.publish({ ids: gl.server.drafts.map(({ id }) => id), note: "In short" });
      return { code: 0, stdout: "", stderr: "" };
    };
    expect(await submit({ event: "REQUEST_CHANGES" })).toEqual({
      ok: true,
      note: expect.stringContaining("didn't take your request for changes"),
    });
  });

  it("sends one review at a time", async () => {
    const [first, second] = await Promise.all([submit(), submit()]);
    expect(first).toEqual({ ok: true });
    expect(second).toMatchObject({ reason: "refused" });
    expect(written()).toHaveLength(2);
  });
});

describe("conversations on GitLab", () => {
  it("replies once, as the account that was shown", async () => {
    expect(await service.reply(PR, "abc1", "Because", "someone")).toMatchObject({
      reason: "account_changed",
    });
    expect(await service.reply(PR, "nope", "Because", "me")).toMatchObject({ reason: "refused" });
    expect(written()).toEqual([]);
    expect(await service.reply(PR, "abc1", "Because", "me")).toEqual({ ok: true });
    expect(gl.server.sent).toEqual(["POST /discussions/abc1/notes"]);
  });

  it("looks for a reply that got no answer before it sends it again", async () => {
    gl.server.instead = (what) => {
      if (!what.endsWith("/notes")) return gl.server.notes.length ? TIMEOUT : undefined;
      gl.server.notes.push({ id: "n", body: "Because", author: { username: "me" } });
      return TIMEOUT;
    };
    expect(await service.reply(PR, "abc1", "Because", "me")).toMatchObject({ reason: "unclear" });
    gl.server.instead = undefined;
    expect(await service.reply(PR, "abc1", "Because", "me")).toMatchObject({ ok: true });
    expect(written()).toEqual(["Because"]);
  });

  it("resolves, and only where GitLab lets the person", async () => {
    expect(await service.resolve(PR, "abc1", false)).toMatchObject({ reason: "refused" });
    expect(await service.resolve(PR, "abc1", true)).toEqual({ ok: true });
    expect(gl.server.resolved).toBe(true);
  });
});
