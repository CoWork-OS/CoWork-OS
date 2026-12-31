import { randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalPreviewProcessInfo } from "../../../shared/local-preview";
import type { Task, Workspace } from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";
import {
  describePreviewSource,
  resolvePreviewCheckout,
  type PreviewCheckout,
} from "../preview-checkout";
import { summarizeVisualCheck, type SavedVisualCheck } from "../visual-checks";

const { resolveCheckout, git } = vi.hoisted(() => ({
  resolveCheckout: vi.fn(),
  git: { getRepoRoot: vi.fn(), getHeadCommit: vi.fn(), getStatus: vi.fn() },
}));
vi.mock("../../terminal/terminal-checkout", () => ({ resolveTerminalCheckout: resolveCheckout }));
vi.mock("../../git/GitService", () => ({ GitService: git }));
vi.mock("../../database/SecureSettingsRepository", () => ({
  DELETE_SECURE_SETTINGS: Symbol("delete"),
}));

describe("local visual check provenance", () => {
  const workspaceId = randomUUID();
  const taskId = randomUUID();
  const root = realpathSync(tmpdir());
  const branch = "worktree/a";
  const workspace = { id: workspaceId, path: root } as Workspace;
  const task = { id: taskId, workspaceId } as Task;
  const inspectCandidate = vi.fn();
  const manager = { inspectCandidate, getWorktreeInfo: vi.fn() };
  const daemon = { getWorktreeManager: () => manager } as unknown as AgentDaemon;
  const candidate = {
    checkout: root,
    tree: "tree",
    head: "head",
    target: "main-sha",
    baseBranch: "main",
    revision: "run-1",
    startingCommit: "start",
    pending: [],
  };
  const checkout: PreviewCheckout = {
    taskId,
    workspaceId,
    branch,
    root,
    cwd: root,
    head: "head",
    revision: "run-1",
    contentKey: "contents",
  };
  const server = {
    id: "server",
    taskId,
    workspaceId,
    branch,
    workspacePath: root,
    workingDirectory: root,
    status: "ready",
    url: "http://127.0.0.1:4141/",
    checkoutKey: "contents",
  } as LocalPreviewProcessInfo;
  const url = new URL("/demo?parameter=removed#anchor", server.url);
  const entry = {
    id: randomUUID(),
    taskId,
    branch,
    head: "head",
    revision: "run-1",
    contentKey: "contents",
    verdict: "passed",
    start: { dataUrl: "not-returned" },
    result: { dataUrl: "not-returned" },
  } as SavedVisualCheck;

  beforeEach(() => {
    resolveCheckout.mockResolvedValue({ checkout: { kind: "worktree", branch, root }, cwd: root });
    git.getRepoRoot.mockResolvedValue(root);
    manager.getWorktreeInfo.mockResolvedValue({ status: "active", branchName: branch });
    inspectCandidate.mockResolvedValue({ candidate, fingerprint: "pending-files" });
  });

  it("uses a stable identity across rechecks and a fresh candidate revision", async () => {
    const first = await resolvePreviewCheckout(daemon, workspace, task);
    inspectCandidate.mockResolvedValue({
      candidate: { ...candidate, revision: "run-2" },
      fingerprint: "new-rule",
    });
    const second = await resolvePreviewCheckout(daemon, workspace, task);
    expect(first.contentKey).toBe(second.contentKey);
    const summary = summarizeVisualCheck({ ...entry, contentKey: first.contentKey }, second);
    expect(summary).toMatchObject({
      status: "passed",
      revision: "run-1",
      currentRevision: "run-2",
    });
    expect(summary).not.toHaveProperty("start");
    expect(summary).not.toHaveProperty("result");
    expect(summary).not.toHaveProperty("contentKey");
  });

  it.each(["tree", "head", "target", "baseBranch", "startingCommit"])(
    "invalidates proof when %s changes",
    async (field) => {
      const first = await resolvePreviewCheckout(daemon, workspace, task);
      inspectCandidate.mockResolvedValue({
        candidate: { ...candidate, [field]: "changed" },
        fingerprint: "pending-files",
      });
      const second = await resolvePreviewCheckout(daemon, workspace, task);
      const summary = summarizeVisualCheck({ ...entry, contentKey: first.contentKey }, second);
      expect(summary).toMatchObject({ status: "stale", verdict: "passed" });
      expect(summary.currentRevision).toBeUndefined();
    },
  );

  it("binds dirty files by their inspected bytes even when pending paths stay the same", async () => {
    const dirty = { ...candidate, pending: ["app.ts"] };
    inspectCandidate.mockResolvedValue({ candidate: dirty, fingerprint: "old" });
    const first = await resolvePreviewCheckout(daemon, workspace, task);
    inspectCandidate.mockResolvedValue({ candidate: dirty, fingerprint: "new" });
    const second = await resolvePreviewCheckout(daemon, workspace, task);
    expect(first.contentKey).not.toBe(second.contentKey);
  });

  it("refuses a second, nested repository even below an approved root", async () => {
    git.getRepoRoot.mockResolvedValueOnce(root).mockResolvedValueOnce(join(root, "foreign"));
    await expect(resolvePreviewCheckout(daemon, workspace, task)).rejects.toThrow(
      "different checkout",
    );
  });

  it("does not use a plain workspace's HEAD as proof of uncommitted contents", async () => {
    resolveCheckout.mockResolvedValue({ checkout: { kind: "workspace", branch, root }, cwd: root });
    git.getHeadCommit.mockResolvedValue("base-sha");
    git.getStatus.mockResolvedValue(" M app.ts");
    expect((await resolvePreviewCheckout(daemon, workspace, task)).contentKey).toBe("");
  });

  it("confirms only the active managed origin, dropping query strings and fragments", () => {
    expect(describePreviewSource(checkout, url, [server])).toMatchObject({
      state: "confirmed",
      route: "/demo",
    });
    for (const page of [
      new URL("https://example.invalid/path?query#anchor"),
      new URL("http://127.0.0.1:4545/"),
    ]) {
      expect(describePreviewSource(checkout, page, [server])).toMatchObject({
        state: "unknown",
        route: page.origin,
      });
    }
    expect(describePreviewSource(checkout, url, [{ ...server, status: "stopped" }]).state).toBe(
      "unknown",
    );
    expect(
      describePreviewSource(checkout, url, [{ ...server, checkoutKey: undefined }]).state,
    ).toBe("unknown");
  });

  it("distinguishes a server from the wrong checkout from a stale one", () => {
    for (const change of [
      { taskId: "other" },
      { workspaceId: "other" },
      { branch: "other" },
      { workspacePath: join(root, "other") },
      { workingDirectory: join(root, "..", "other") },
    ]) {
      expect(describePreviewSource(checkout, url, [{ ...server, ...change }]).state).toBe(
        "mismatch",
      );
    }
    expect(
      describePreviewSource(checkout, url, [{ ...server, checkoutKey: "earlier" }]).state,
    ).toBe("stale");
    expect(summarizeVisualCheck(entry).status).toBe("stale");
    expect(summarizeVisualCheck({ ...entry, contentKey: "" }, checkout).status).toBe("unverified");
  });
});
