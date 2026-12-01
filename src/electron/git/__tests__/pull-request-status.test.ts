import os from "os";
import { describe, expect, it, vi } from "vitest";
import {
  ghCandidates,
  PullRequestStatusReader,
  PULL_REQUEST_STATUS_FRESH_MS,
  resolveGh,
  type RunGh,
} from "../pull-request-status";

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
