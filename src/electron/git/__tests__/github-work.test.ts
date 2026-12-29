import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Workspace } from "../../../shared/types";
import { readRepository } from "../../onboarding/project-history";
import { GITHUB_WORK_FRESH_MS, GitHubWorkReader, gitHubRepositoryOf } from "../github-work";
import type { GitHubSessionRow } from "../../database/github-sessions-sql";
import type { RunGh } from "../pull-request-status";

const remote = (name: string, url: string, extra = "") =>
  `[remote "${name}"]\n\turl = ${url}\n${extra}\tfetch = +refs/heads/*:refs/remotes/${name}/*\n`;
const ORIGIN = remote("origin", "https://github.com/acme/widgets.git");

describe("which repository a checkout belongs to", () => {
  it("prefers what gh was told, then upstream, then origin", () => {
    const upstream = remote("upstream", "git@github.com:big/widgets.git");
    expect(gitHubRepositoryOf(ORIGIN)).toEqual({ owner: "acme", repo: "widgets" });
    expect(gitHubRepositoryOf(ORIGIN + upstream)).toEqual({ owner: "big", repo: "widgets" });
    const chosen = remote("origin", "https://github.com/acme/widgets", "\tgh-resolved = base\n");
    expect(gitHubRepositoryOf(chosen + upstream)?.owner).toBe("acme");
    const named = remote("origin", "https://github.com/a/b", "\tgh-resolved = other/repo\n");
    expect(gitHubRepositoryOf(named)).toEqual({ owner: "other", repo: "repo" });
  });

  it("reads SSH addresses and aliases, and nothing outside github.com", () => {
    const of = (url: string) => gitHubRepositoryOf(remote("origin", url));
    expect(of("ssh://git@github.com/acme/widgets")?.repo).toBe("widgets");
    expect(of("git@github.com-work:acme/widgets.git")?.owner).toBe("acme");
    for (const url of [
      "https://gitlab.com/acme/widgets",
      "https://github.com.evil.example/acme/widgets",
      "https://github.com-evil.example/acme/widgets",
      "https://github.com/acme",
      "https://github.com/acme/widgets/extra",
      "https://github.com/-flag/widgets",
      "../widgets",
    ])
      expect(of(url), url).toBeNull();
  });

  it("finds it from a folder inside a real checkout and from a linked worktree", async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "github-work-")));
    try {
      const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "pipe" });
      git("init", "-q", "main");
      git("-C", "main", "remote", "add", "origin", "https://github.com/acme/widgets.git");
      git("-C", "main", "config", "user.name", "Local fixture");
      git("-C", "main", "config", "user.email", "fixture@example.invalid");
      git("-C", "main", "config", "commit.gpgsign", "false");
      git("-C", "main", "commit", "-q", "--allow-empty", "-m", "start");
      git("-C", "main", "worktree", "add", "-q", "../linked");
      fs.mkdirSync(path.join(dir, "main", "docs"));
      for (const folder of ["main/docs", "linked"]) {
        const { config } = await readRepository(path.join(dir, folder), os.homedir());
        expect(gitHubRepositoryOf(config ?? "")).toEqual({ owner: "acme", repo: "widgets" });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

const workspace = (id: string, lastUsedAt: number): Workspace =>
  ({ id, name: id, path: `/projects/${id}`, createdAt: 0, lastUsedAt }) as Workspace;
const pull = (number: number, body = {}) => ({
  number,
  title: `PR ${number}`,
  updatedAt: "2027-01-14T10:00:00Z",
  isCrossRepository: false,
  headRefName: `branch-${number}`,
  ...body,
});
const answer = (pulls: unknown[], refused = false) => ({
  code: 0,
  stderr: "",
  stdout: JSON.stringify({
    data: {
      viewer: { login: "me" },
      repository: { pullRequests: { nodes: pulls }, issues: { nodes: [] } },
      asked: refused ? null : { nodes: [] },
    },
  }),
});
const session = (id: string, body: Partial<GitHubSessionRow>): GitHubSessionRow => ({
  id,
  title: id,
  workspaceId: "widgets",
  prompt: "",
  result: "",
  ...body,
});
const address = (number: number) => `https://github.com/acme/widgets/pull/${number}`;

function setup(sessions: GitHubSession[] = [], pulls = [1, 2, 3].map((n) => pull(n))) {
  const clock = { now: 1_000_000 };
  const run = vi.fn<RunGh>(async () => answer(pulls));
  const reader = new GitHubWorkReader({
    workspaces: () => [workspace("old-copy", 1), workspace("widgets", 2), workspace("notes", 3)],
    configOf: async (folder) => (folder.endsWith("notes") ? undefined : ORIGIN),
    sessions: () => sessions,
    run,
    now: () => clock.now,
  });
  return { reader, run, clock };
}

describe("GitHubWorkReader", () => {
  it("lists each repository once, in the folder used last, without asking GitHub", async () => {
    const { reader, run } = setup();
    expect(await reader.projects()).toEqual([
      { owner: "acme", repo: "widgets", workspaceId: "widgets", name: "widgets" },
    ]);
    expect(run).not.toHaveBeenCalled();
  });

  it("only reads, and passes names as values of the query", async () => {
    const { reader, run } = setup();
    await reader.read();
    const [args] = run.mock.calls[0];
    expect(args.slice(0, 4)).toEqual(["api", "graphql", "--hostname", "github.com"]);
    expect(args).toContain("owner=acme");
    expect(args.join(" ")).not.toMatch(/mutation|acme\/widgets\)/);
  });

  it("knows the session on an item by its request, its report and its branch", async () => {
    const { reader } = setup([
      session("asked", { prompt: `Review ${address(1)}` }),
      session("branch", { branch: "branch-2" }),
      session("older", { prompt: address(1) }),
      session("reported", { result: `Opened ${address(3)}`, workspaceId: "elsewhere" }),
    ]);
    const [project] = (await reader.read()).projects;
    expect(project.items.map((item) => [item.number, item.session?.taskId])).toEqual([
      [1, "asked"],
      [2, "branch"],
      [3, "reported"],
    ]);
  });

  it("names every session that may have opened a pull request", async () => {
    const pr = { owner: "Acme", repo: "widgets", number: 2, url: address(2) };
    const { reader, run } = setup([
      session("list", { prompt: `${address(1)} ${address(2)}` }),
      session("branch", { branch: "branch-2" }),
      session("other", { branch: "branch-2", workspaceId: "notes" }),
      session("reported", { result: `Opened ${address(2)}` }),
    ]);
    expect(await reader.sessionsOn(pr, "branch-2")).toEqual(["list", "branch", "reported"]);
    expect(await reader.sessionsOn(pr)).toEqual(["list", "reported"]);
    expect(run).not.toHaveBeenCalled();
  });

  it("doesn't take a list of links, or a branch of another repository or fork, for work", async () => {
    const all = [1, 2, 3, 4].map(address).join(" ");
    const { reader } = setup(
      [
        session("list", { prompt: all }),
        session("report", { result: `${address(1)} ${address(2)}` }),
        session("other", { branch: "branch-1", workspaceId: "notes" }),
        session("fork", { branch: "branch-3" }),
      ],
      [pull(1), pull(2), pull(3, { isCrossRepository: true })],
    );
    const [project] = (await reader.read()).projects;
    expect(project.items.every((item) => !item.session)).toBe(true);
  });

  it("asks once while an answer is fresh, and again when told to", async () => {
    const { reader, run, clock } = setup();
    await Promise.all([reader.read(), reader.read()]);
    await reader.read();
    await reader.read(true);
    expect(run).toHaveBeenCalledTimes(1);
    clock.now += 6_000;
    await reader.read(true);
    expect(run).toHaveBeenCalledTimes(2);
    clock.now += GITHUB_WORK_FRESH_MS;
    await reader.read();
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("keeps the last list when GitHub fails, and says what is wrong", async () => {
    const { reader, run, clock } = setup();
    await reader.read();
    clock.now += GITHUB_WORK_FRESH_MS;
    run.mockResolvedValue({ code: 1, stdout: "", stderr: "API rate limit exceeded" });
    const work = await reader.read();
    expect(work.problem).toBeUndefined();
    expect(work.projects[0]).toMatchObject({
      readAt: 1_000_000,
      error: expect.stringMatching(/hourly limit.* the list from before\.$/),
    });
    expect(work.projects[0].items).toHaveLength(3);
  });

  it("tells how to sign in, and forgets it once that worked", async () => {
    const { reader, run, clock } = setup();
    run.mockResolvedValue({ code: 4, stdout: "", stderr: "To get started, run: gh auth login" });
    expect((await reader.read()).problem).toContain("gh auth login");
    run.mockResolvedValue({ code: null, stdout: "", stderr: "", missing: true });
    clock.now += GITHUB_WORK_FRESH_MS;
    expect((await reader.read()).problem).toContain("Install the GitHub CLI");
    run.mockResolvedValue(answer([pull(1)]));
    clock.now += GITHUB_WORK_FRESH_MS;
    const work = await reader.read();
    expect(work.problem).toBeUndefined();
    expect(work.projects[0].error).toBeUndefined();
  });

  it("uses an answer that is only partly refused", async () => {
    const { reader, run } = setup();
    run.mockResolvedValue({ ...answer([pull(1)], true), code: 1, stderr: "search was refused" });
    const [project] = (await reader.read()).projects;
    expect(project.error).toContain("refused a part");
    expect(project.items).toHaveLength(1);
  });
});
