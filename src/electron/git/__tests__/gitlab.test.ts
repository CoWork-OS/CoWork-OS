import { describe, expect, it, vi } from "vitest";
import type { PullRequestRef } from "../../../shared/pull-request-follow-up";
import type { ReleaseCriteria } from "../../../shared/release-review";
import { assessRemote } from "../../release-review/remote";
import { GitHubWorkReader } from "../github-work";
import {
  acceptMergeRequest,
  callMergeRequest,
  glabCandidates,
  glabProblem,
  glabSettings,
  readMergeRequest,
} from "../gitlab";
import type { RunHostCli } from "../host-cli";
import { PullRequestStatusReader } from "../pull-request-status";

vi.mock("../../utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const PR: PullRequestRef = {
  url: "https://gitlab.com/acme/tools/widgets/-/merge_requests/7",
  host: "gitlab",
  owner: "acme/tools",
  repo: "widgets",
  number: 7,
};
const HEAD = "a".repeat(40);
const said = (stderr: string, stdout = "", code = 1) => ({ code, stdout, stderr });
const ok = (data: unknown) => ({ code: 0, stdout: JSON.stringify(data), stderr: "" });
const mergeRequest = (body: Record<string, unknown> = {}) => ({
  iid: "7",
  title: "Add widgets",
  state: "opened",
  sourceBranch: "widgets",
  targetBranch: "main",
  diffHeadSha: HEAD,
  detailedMergeStatus: "MERGEABLE",
  ...body,
});
const page = (body: Record<string, unknown> = {}, username: string | null = "me") => ({
  data: {
    currentUser: username && { username },
    project: { mergeRequest: mergeRequest(body) },
  },
});
/** Answers the GraphQL questions in turn, and every other request with `rest`. */
const glab = (graphql: unknown[], rest: (at: string) => unknown = () => ({})) => {
  const left = [...graphql];
  return vi.fn<RunHostCli>(async (args) =>
    ok(args.includes("graphql") ? (left.length > 1 ? left.shift() : left[0]) : rest(args.at(-1)!)),
  );
};

describe("starting `glab`", () => {
  it("looks only in folders an administrator or Homebrew writes to", () => {
    for (const platform of ["darwin", "linux", "win32"] as const)
      for (const file of glabCandidates(platform)) expect(file).not.toMatch(/Users|~|\.local/);
  });

  it("never passes a token on that is meant for another server", () => {
    const token = { GITLAB_TOKEN: "example-value" };
    expect(glabSettings(token).GITLAB_TOKEN).toBe("example-value");
    expect(glabSettings({ ...token, GITLAB_HOST: "https://gitlab.com" }).GITLAB_TOKEN).toBeTruthy();
    for (const server of ["gitlab.example.com", "https://gitlab.com.evil.example"])
      expect(glabSettings({ ...token, GITLAB_HOST: server })).not.toHaveProperty("GITLAB_TOKEN");
  });

  it("names gitlab.com in every request, and sends text through its input", async () => {
    const run = glab([page()]);
    await callMergeRequest(run, PR, "POST", "/notes", { body: "Private words" });
    await acceptMergeRequest(run, PR, HEAD);
    await readMergeRequest(run, PR, Date.now);
    for (const [args] of run.mock.calls)
      expect(args.slice(0, 3)).toEqual(["api", "--hostname", "gitlab.com"]);
    const [args, options] = run.mock.calls[0];
    expect(args).toContain("projects/acme%2Ftools%2Fwidgets/merge_requests/7/notes");
    expect(args.join(" ")).not.toContain("Private words");
    expect(options?.input).toContain("Private words");
    expect(JSON.parse(run.mock.calls[1][1]!.input!)).toEqual({ sha: HEAD });
  });

  it("knows why there is no answer", () => {
    for (const [out, problem] of [
      [{ code: null, stdout: "", stderr: "", missing: true }, "gh_missing"],
      [said("glab: 401 Unauthorized (HTTP 401)"), "gh_signed_out"],
      [said("No token found. Run `glab auth login`"), "gh_signed_out"],
      [said("glab: 404 Project Not Found (HTTP 404)"), "not_found"],
      [said("glab: Too Many Requests (HTTP 429)"), "rate_limited"],
      [said("dial tcp: no such host"), "failed"],
    ] as const)
      expect(glabProblem(out), out.stderr).toBe(problem);
  });
});

describe("reading a merge request", () => {
  it("wants a sign-in, though GitLab shows a public one to anybody", async () => {
    const read = await readMergeRequest(glab([page({}, null)]), PR, Date.now);
    expect(read).toMatchObject({ ok: false, reason: "gh_signed_out" });
    expect(read).toHaveProperty("message", expect.stringContaining("glab auth login"));
  });

  it("names the account that can't see it", async () => {
    const hidden = { data: { currentUser: { username: "me" }, project: null } };
    expect(await readMergeRequest(glab([hidden]), PR, Date.now)).toEqual({
      ok: false,
      reason: "not_found",
      message: "GitLab couldn't find this merge request, or the account me can't see it.",
    });
  });

  it("finds a failed job behind the first hundred", async () => {
    const jobs = (nodes: unknown[], hasNextPage: boolean) => ({
      headPipeline: {
        sha: HEAD,
        status: "RUNNING",
        jobs: { count: 2, pageInfo: { hasNextPage, endCursor: "next" }, nodes },
      },
    });
    const run = glab([
      page(jobs([{ name: "unit", status: "SUCCESS" }], true)),
      page(jobs([{ name: "lint", status: "FAILED" }], false)),
    ]);
    const read = await readMergeRequest(run, PR, Date.now);
    expect(read).toMatchObject({
      page: { status: { checks: { failingNames: ["lint"] } }, leftOut: { checks: 0 } },
    });
    expect(run.mock.calls[1][1]?.input).toContain('"after":"next"');
  });

  it("asks GitLab to look when it hasn't checked for conflicts, and nothing more", async () => {
    const run = glab([page({ detailedMergeStatus: "UNCHECKED" })]);
    await readMergeRequest(run, PR, Date.now);
    expect(run.mock.calls.map(([args]) => args.slice(3, 5))).toEqual([
      ["-X", "POST"],
      ["-X", "GET"],
    ]);
    const settled = glab([page()]);
    await readMergeRequest(settled, PR, Date.now);
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("finds the commit of a squash, which is no merge commit", async () => {
    const squashed = "e".repeat(40);
    const read = await readMergeRequest(
      glab([page({ state: "merged" })], () => ({ squash_commit_sha: squashed, sha: HEAD })),
      PR,
      Date.now,
    );
    expect(read).toMatchObject({ page: { status: { state: "merged", mergeSha: squashed } } });
  });

  it("is read from GitLab for the chip, and never from GitHub", async () => {
    const gh = vi.fn<RunHostCli>();
    const commits = (at: string) =>
      at.includes("/commits?") ? [{ id: "f".repeat(40) }, { id: HEAD }] : {};
    const reader = new PullRequestStatusReader(gh, () => 1, glab([page()], commits));
    expect(await reader.read(PR)).toMatchObject({ ok: true, status: { title: "Add widgets" } });
    expect(await reader.hasCommit(PR, HEAD)).toBe(true);
    expect(await reader.hasCommit(PR, "d".repeat(40))).toBe(false);
    expect(gh).not.toHaveBeenCalled();
  });
});

describe("a merge request in a release review", () => {
  const target = "b".repeat(40);
  const checked = page({
    targetBranch: "release/1.0",
    headPipeline: {
      sha: HEAD,
      status: "SUCCESS",
      jobs: { count: 1, pageInfo: {}, nodes: [{ name: "unit", status: "SUCCESS" }] },
    },
  });
  const assess = async (branch: (at: string) => unknown) => {
    const reader = new PullRequestStatusReader(vi.fn(), () => 1, glab([checked], branch));
    const result = await reader.read(PR);
    if (!result.ok) throw new Error(result.message);
    const patch = { head: HEAD, branch: "widgets", target, baseBranch: "release/1.0" };
    const criteria = { requiredChecks: ["unit"] } as ReleaseCriteria;
    return assessRemote(
      { at: 1, status: result.status },
      patch,
      ["acme/tools/widgets"],
      criteria,
      1,
    );
  };

  it("counts its checks while the target branch is where the review saw it", async () => {
    const at = "projects/acme%2Ftools%2Fwidgets/repository/branches/release%2F1.0";
    const found = await assess((asked) => (asked === at ? { commit: { id: target } } : {}));
    expect(found).toMatchObject({ checksPassed: true, summary: "Open · 1 named check passed" });
  });

  it("doesn't once the target moved or can't be read", async () => {
    for (const answer of [{ commit: { id: "c".repeat(40) } }, {}])
      expect((await assess(() => answer)).checksPassed).toBe(false);
  });
});

describe("the merge requests in the Work list", () => {
  const configs: Record<string, string> = {
    one: '[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n',
    two: '[remote "origin"]\n\turl = https://gitlab.com/acme/widgets.git\n',
  };
  const reader = (run: RunHostCli, runGlab: RunHostCli) =>
    new GitHubWorkReader({
      workspaces: () => ["one", "two"].map((id) => ({ id, name: id, path: `/${id}` })) as never,
      sessions: () => [],
      run,
      runGlab,
      configOf: async (folder: string) => configs[folder.slice(1)],
    } as never);
  const list = {
    data: {
      currentUser: { username: "me" },
      project: {
        mergeRequests: { count: 1, nodes: [{ iid: "7", title: "On GitLab", author: null }] },
      },
    },
  };

  it("asks each host for its own project, also when they share a name", async () => {
    const gh = vi.fn<RunHostCli>(async () => said("", "", 1));
    const { projects } = await reader(gh, glab([list])).read();
    expect(projects.map(({ host, items }) => [host, items.map(({ title }) => title)])).toEqual([
      [undefined, []],
      ["gitlab", ["On GitLab"]],
    ]);
  });

  it("says that GitLab's sign-in is missing, not GitHub's", async () => {
    const signedOut = { data: { ...list.data, currentUser: null } };
    const gh = vi.fn<RunHostCli>(async () => said("", "", 1));
    const { projects } = await reader(gh, glab([signedOut])).read();
    expect(projects[1].error).toContain("glab auth login --hostname gitlab.com");
    expect(projects[0].error).not.toContain("GitLab");
  });
});
