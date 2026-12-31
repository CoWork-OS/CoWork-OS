import { EventEmitter } from "events";
import fs from "fs";
import os from "os";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ghCandidates,
  PullRequestStatusReader,
  PULL_REQUEST_STATUS_FRESH_MS,
  resolveGh,
  runGh,
  type RunGh,
} from "../pull-request-status";

const execFile = vi.hoisted(() => vi.fn());
vi.mock("child_process", async (original) => ({
  ...(await original<typeof import("child_process")>()),
  execFile,
}));

const PR = {
  url: "https://github.com/acme/widgets/pull/42",
  owner: "acme",
  repo: "widgets",
  number: 42,
};

const ok = (body: Record<string, unknown> = {}) => ({
  code: 0,
  stderr: "",
  stdout: JSON.stringify({
    number: 42,
    url: PR.url,
    title: "Add widgets",
    state: "OPEN",
    isDraft: false,
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "",
    statusCheckRollup: [],
    comments: [],
    reviews: [],
    ...body,
  }),
});

describe("PullRequestStatusReader", () => {
  it("asks gh for the pull request by its URL and summarizes the answer", async () => {
    const run = vi.fn<RunGh>(async () => ok());
    const result = await new PullRequestStatusReader(run, () => 1000).read(PR);
    expect(run).toHaveBeenCalledWith([
      "pr",
      "view",
      PR.url,
      "--json",
      expect.stringContaining("statusCheckRollup"),
    ]);
    expect(result).toMatchObject({
      ok: true,
      status: { number: 42, state: "open", title: "Add widgets" },
    });
  });

  it("reuses a fresh answer, shares one in flight, and asks again when forced or stale", async () => {
    let now = 1000;
    const run = vi.fn<RunGh>(async () => ok());
    const reader = new PullRequestStatusReader(run, () => now);
    await Promise.all([reader.read(PR), reader.read(PR)]);
    expect(run).toHaveBeenCalledTimes(1);
    await reader.read(PR);
    expect(run).toHaveBeenCalledTimes(1);
    await reader.read(PR, { force: true });
    expect(run).toHaveBeenCalledTimes(2);
    now += PULL_REQUEST_STATUS_FRESH_MS;
    await reader.read(PR);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("says when gh is missing, signed out, or can't see the pull request", async () => {
    const read = (out: Awaited<ReturnType<RunGh>>) =>
      new PullRequestStatusReader(async () => out).read(PR);
    expect(await read({ code: null, stdout: "", stderr: "", missing: true })).toMatchObject({
      ok: false,
      reason: "gh_missing",
    });
    expect(
      await read({
        code: 4,
        stdout: "",
        stderr: "To get started with GitHub CLI, please run:  gh auth login",
      }),
    ).toMatchObject({ ok: false, reason: "gh_signed_out" });
    expect(
      await read({
        code: 1,
        stdout: "",
        stderr: "GraphQL: Could not resolve to a PullRequest with the number of 42.",
      }),
    ).toMatchObject({ ok: false, reason: "not_found" });
    expect(await read({ code: 1, stdout: "", stderr: "boom" })).toMatchObject({
      ok: false,
      reason: "failed",
    });
  });

  it("names the account that can't see the pull request", async () => {
    const reader = new PullRequestStatusReader(async (args) =>
      args[0] === "api"
        ? { code: 0, stdout: '{"data":{"viewer":{"login":"sam-home"}}}', stderr: "" }
        : { code: 1, stdout: "", stderr: "GraphQL: Could not resolve to a Repository" },
    );
    expect(await reader.read(PR)).toMatchObject({
      reason: "not_found",
      message: "GitHub couldn't find this pull request, or the account sam-home can't see it.",
    });
  });

  it("knows which commits a pull request has, and says no when it can't tell", async () => {
    const answers = [
      { ...ok(), stdout: JSON.stringify({ commits: [{ oid: "a" }, null, { oid: "b" }] }) },
      { ...ok(), stdout: JSON.stringify({ commits: [{ oid: "a" }] }) },
      { ...ok(), stdout: "{}" },
      { ...ok(), stdout: "not JSON" },
      { code: 1, stdout: JSON.stringify({ commits: [{ oid: "b" }] }), stderr: "offline" },
    ];
    const run = vi.fn<RunGh>(async () => answers.shift()!);
    const reader = new PullRequestStatusReader(run);
    expect(await reader.hasCommit(PR, "b")).toBe(true);
    expect(run).toHaveBeenCalledWith(["pr", "view", PR.url, "--json", "commits"]);
    for (let i = 0; i < 4; i += 1) expect(await reader.hasCommit(PR, "b")).toBe(false);
  });

  it("reads the merge commit only of a merged pull request", async () => {
    const mergeCommit = { oid: "c".repeat(40) };
    const read = (body: Record<string, unknown>) =>
      new PullRequestStatusReader(vi.fn<RunGh>(async () => ok(body))).read(PR);
    expect(await read({ state: "MERGED", mergeCommit })).toMatchObject({
      status: { mergeSha: mergeCommit.oid },
    });
    for (const body of [
      { state: "OPEN", mergeCommit },
      { state: "MERGED", mergeCommit: null },
      { state: "MERGED", mergeCommit: { oid: "--upload-pack=x" } },
    ])
      expect((await read(body)) as object).not.toHaveProperty("status.mergeSha");
  });

  it("rejects output that isn't this pull request", async () => {
    const reader = new PullRequestStatusReader(async () => ok({ number: 7 }));
    expect(await reader.read(PR)).toMatchObject({ ok: false, reason: "failed" });
    const garbled = new PullRequestStatusReader(async () => ({
      code: 0,
      stdout: "not json",
      stderr: "",
    }));
    expect(await garbled.read(PR)).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("finding gh", () => {
  it("looks only in system and Homebrew install folders, never the home folder", () => {
    for (const platform of ["darwin", "linux", "win32"] as const) {
      const candidates = ghCandidates(platform);
      expect(candidates.length).toBeGreaterThan(0);
      for (const candidate of candidates) {
        expect(candidate.startsWith(os.homedir())).toBe(false);
        expect(candidate).not.toMatch(/\.local|\.cargo|node_modules/);
      }
    }
    expect(ghCandidates("darwin")).toEqual([
      "/opt/homebrew/bin/gh",
      "/usr/local/bin/gh",
      "/usr/bin/gh",
    ]);
  });

  it("picks the first one installed, or none", () => {
    expect(resolveGh("darwin", (file) => file === "/usr/local/bin/gh")).toBe("/usr/local/bin/gh");
    expect(resolveGh("darwin", () => false)).toBeNull();
  });
});

describe("text for gh", () => {
  afterEach(() => vi.restoreAllMocks());

  it("goes through standard input, and gh may stop before it read all of it", async () => {
    vi.spyOn(fs, "statSync").mockReturnValue({ isFile: () => true } as fs.Stats);
    const stdin = Object.assign(new EventEmitter(), { end: vi.fn() });
    execFile.mockImplementation((_file, _args, _options, done) => {
      stdin.end.mockImplementation(() => {
        stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
        done(Object.assign(new Error("gh"), { code: 1 }), "", "HTTP 401");
      });
      return { stdin };
    });
    const result = await runGh(["api", "graphql", "--input", "-"], {
      input: "a secret plan",
      maxBuffer: 99,
    });
    expect(result).toMatchObject({ code: 1, stderr: "HTTP 401" });
    expect(stdin.end).toHaveBeenCalledWith("a secret plan");
    const [, args, options] = execFile.mock.calls[0];
    expect(args.join(" ")).not.toContain("secret");
    expect(options.maxBuffer).toBe(99);
  });
});
