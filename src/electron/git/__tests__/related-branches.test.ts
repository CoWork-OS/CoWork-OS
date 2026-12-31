import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalPreviewProcessInfo } from "../../../shared/local-preview";
import type { Task, WorktreeCheck } from "../../../shared/types";
import type { AgentDaemon } from "../../agent/daemon";
import type { SecureSettingsRepository } from "../../database/SecureSettingsRepository";
import { linkedReviewRun, linksKey, type BranchLinks } from "../related-branch-records";
import { RelatedBranchService } from "../related-branches";

const { resolvePreviewCheckout, runReviewCommand, assertShell, manifest, worktrees } = vi.hoisted(
  () => ({
    resolvePreviewCheckout: vi.fn(),
    runReviewCommand: vi.fn(),
    assertShell: vi.fn(),
    manifest: vi.fn(),
    worktrees: vi.fn(),
  }),
);
vi.mock("../../preview/preview-checkout", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../preview/preview-checkout")>()),
  resolvePreviewCheckout,
}));
vi.mock("../worktree-review-command", () => ({ runReviewCommand }));
vi.mock("../../terminal/terminal-shell-policy", () => ({
  assertTerminalShellAllowed: assertShell,
}));
vi.mock("../GitService", () => ({
  GitService: { hasTrackedManifest: manifest, listWorktrees: worktrees },
}));
vi.mock("../../database/SecureSettingsRepository", () => ({
  SecureSettingsRepository: { isInitialized: () => false },
}));

describe("linked API and client checkouts", () => {
  const clientId = randomUUID(),
    apiId = randomUUID(),
    workspaceId = randomUUID(),
    apiWorkspaceId = randomUUID();
  let dir: string;
  let client: Task, api: Task;
  let clientKey: string, apiKey: string;
  let host: AgentDaemon;
  let service: RelatedBranchService;
  let settings: SecureSettingsRepository;
  const approval = vi.fn();
  const recipe = vi.fn();
  const previews = { list: vi.fn(), health: vi.fn() };
  const access = vi.fn();
  const prior = {
    taskId: clientId,
    runId: "regular",
    revision: "regular-revision",
    checkedAt: 1,
    passed: true,
  } as WorktreeCheck;
  const rows = new Map<string, BranchLinks>();
  let last: WorktreeCheck;
  let preview: LocalPreviewProcessInfo;
  const link = () => service.link(clientId, apiId, prior.revision, access);
  const target = async () => (await service.list(clientId, access)).targets[0];
  const check = async () => service.check(clientId, apiId, (await target()).plan!.binding, access);
  beforeEach(() => {
    vi.resetAllMocks();
    rows.clear();
    dir = realpathSync(mkdtempSync(join(tmpdir(), "related-branches-")));
    const clientPath = join(dir, "client"),
      apiPath = join(dir, "api");
    mkdirSync(clientPath);
    mkdirSync(apiPath);
    writeFileSync(
      join(apiPath, "package.json"),
      JSON.stringify({ scripts: { dev: "node server.cjs" } }),
    );
    writeFileSync(
      join(clientPath, "package.json"),
      JSON.stringify({ scripts: { "test:integration": "node integration.cjs" } }),
    );
    client = {
      id: clientId,
      workspaceId,
      runId: "regular",
      worktreePath: clientPath,
      worktreeBranch: "feature/client",
      worktreeStatus: "active",
    } as Task;
    api = {
      id: apiId,
      workspaceId: apiWorkspaceId,
      runId: "api-run",
      worktreePath: apiPath,
      worktreeBranch: "feature/api",
      worktreeStatus: "active",
    } as Task;
    clientKey = "client-key";
    apiKey = "api-key";
    last = prior;
    settings = {
      update: (key: string, fn: (row?: BranchLinks) => BranchLinks) =>
        rows.set(key, fn(rows.get(key))),
      loadWithStatus: (key: string) =>
        rows.has(key) ? { status: "success", data: rows.get(key) } : { status: "not_found" },
    } as unknown as SecureSettingsRepository;
    approval.mockResolvedValue(true);
    recipe.mockReturnValue(null);
    const manager = {
      getSetupRecipe: recipe,
      listForWorkspace: async () => [
        {
          taskId: apiId,
          workspaceId: apiWorkspaceId,
          branchName: api.worktreeBranch,
          worktreePath: api.worktreePath,
          status: "active",
        },
      ],
    };
    host = {
      getTaskById: async (id: string) =>
        id === clientId ? { ...client } : id === apiId ? { ...api } : undefined,
      getWorkspaceById: (id: string) => ({ id, name: id === workspaceId ? "Client" : "API" }),
      listWorkspaces: () => [{ id: workspaceId }, { id: apiWorkspaceId, name: "API" }],
      getWorktreeManager: () => manager,
      assertTaskWorkspaceFilesystemAccess: vi.fn(),
      requestApproval: approval,
      withWorktreeCheck: async (_task: Task, fn: (task: Task) => Promise<unknown>) => {
        client.runId = randomUUID();
        return fn({ ...client });
      },
    } as unknown as AgentDaemon;
    resolvePreviewCheckout.mockImplementation(async (_host, _workspace, task: Task) => {
      const isClient = task.id === clientId;
      const key = isClient ? clientKey : apiKey;
      return {
        revision: isClient ? last.revision : "api-revision",
        candidate: {
          head: key,
          checkout: task.worktreePath,
          revision: isClient ? last.revision : "api-revision",
          history: isClient ? [last] : [],
          pending: [],
          state: "passed",
        },
        contentKey: key,
        fingerprint: key,
        root: task.worktreePath,
        changedFiles: 1,
      };
    });
    manifest.mockResolvedValue(true);
    worktrees.mockImplementation(async (path: string) => [{ path }]);
    preview = {
      id: "managed",
      taskId: apiId,
      workspaceId: apiWorkspaceId,
      status: "ready",
      host: "127.0.0.1",
      port: 4212,
      url: "http://127.0.0.1:4212/",
      branch: api.worktreeBranch,
      workingDirectory: apiPath,
      workspacePath: apiPath,
      checkoutKey: apiKey,
    } as LocalPreviewProcessInfo;
    previews.list.mockReturnValue([preview]);
    previews.health.mockResolvedValue({ ok: true });
    runReviewCommand.mockResolvedValue({ success: true, exitCode: 0, message: "exit 0" });
    service = new RelatedBranchService(host, settings, previews);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("only lists independently authorized active branches and does not run anything on link", async () => {
    expect(await service.options(clientId, access)).toMatchObject([
      { taskId: apiId, project: "API" },
    ]);
    access.mockImplementation(async (id) => {
      if (id === apiId) throw new Error("denied");
    });
    expect(await service.options(clientId, access)).toEqual([]);
    await expect(link()).rejects.toThrow("denied");
    access.mockReset();
    await link();
    expect((await target()).status).toBe("pending");
    expect(approval).not.toHaveBeenCalled();
    expect(runReviewCommand).not.toHaveBeenCalled();
    await expect(link()).rejects.toThrow("already linked");
  });
  it("does not mistake aliases of one repository for a second repository", async () => {
    worktrees.mockResolvedValue([{ path: dir }]);
    await expect(link()).rejects.toThrow("separate repository");
  });
  it("limits release reads to current proof and independently authorized linked repositories", async () => {
    await link();
    await check();
    const read = () => service.evidence(clientId, prior.revision, access, false);
    const current = (await read()).targets[0];
    expect(current).toMatchObject({
      status: "passed",
      currentRevision: prior.revision,
      revision: "api-revision",
    });
    for (const key of ["details", "checkout", "plan", "preview"])
      expect(current).not.toHaveProperty(key);
    recipe.mockImplementation((id) => (id === apiWorkspaceId ? { copyFiles: ["dev.txt"] } : null));
    expect((await read()).targets[0]).toMatchObject({
      status: "stale",
      currentRevision: undefined,
    });
    access.mockImplementation(async (id) => {
      if (id === apiId) throw new Error("revoked");
    });
    expect((await read()).targets[0]).toMatchObject({ status: "unavailable", workspaceId: "" });
    await expect(service.evidence(clientId, "changed", access, true)).rejects.toThrow("changed");
  });
  it("does not open a removed checkout to review a merge with no dependencies", async () => {
    client.worktreeStatus = "cleaned";
    expect((await service.evidence(clientId, prior.revision, access, false)).targets).toEqual([]);
    expect(resolvePreviewCheckout).not.toHaveBeenCalled();
    await expect(service.list(clientId, access)).rejects.toThrow("available");
  });
  it("runs a host-built command only after a one-time approval, preserving an unchanged previous check", async () => {
    await link();
    const before = (await target()).plan!;
    await service.check(clientId, apiId, before.binding, access);
    expect(approval).toHaveBeenCalledWith(
      clientId,
      "run_command",
      expect.any(String),
      expect.objectContaining({
        command: "npm run test:integration -- --api-url http://127.0.0.1:4212/",
      }),
      expect.objectContaining({
        allowAutoApprove: false,
        noStandingApproval: true,
        requireExplicitApproval: true,
        askInFullAccess: true,
      }),
    );
    expect(runReviewCommand).toHaveBeenCalledWith(
      host,
      expect.objectContaining({ id: clientId }),
      client.worktreePath,
      before.command,
      expect.any(Function),
    );
    expect(access).toHaveBeenCalledWith(apiId, "manage");
    expect(client.runId).not.toBe(prior.runId);
    expect(linkedReviewRun(client, clientKey, prior, settings)).toBe("regular");
    expect(linkedReviewRun(client, "changed", prior, settings)).toBe(client.runId);
    expect(linkedReviewRun({ ...client, runId: "later" }, "client-key", prior, settings)).toBe(
      "later",
    );
    service = new RelatedBranchService(host, settings, previews);
    expect(await target()).toMatchObject({ status: "passed", currentRevision: prior.revision });
    last = { ...prior, revision: "rerun", checkedAt: 2 };
    expect((await target()).status).toBe("stale");
    expect((await target()).currentRevision).toBeUndefined();
  });
  it("invalidates proof on either checkout, a new setup recipe or a later failed test", async () => {
    await link();
    await check();
    apiKey = "new-api";
    expect((await target()).status).toBe("stale");
    apiKey = "api-key";
    clientKey = "new-client";
    expect((await target()).status).toBe("stale");
    clientKey = "client-key";
    recipe.mockReturnValue({ setupCommand: "npm ci" });
    expect((await target()).status).toBe("stale");
    runReviewCommand.mockResolvedValue({ success: false, exitCode: 1, message: "Exit 1" });
    await check();
    expect(await target()).toMatchObject({ status: "failed", lastResult: { exitCode: 1 } });
    await service.unlink(clientId, apiId, access);
    expect((await service.list(clientId, access)).targets).toEqual([]);
  });
  it("never executes after an explicit denial or a pre-existing permission denial", async () => {
    await link();
    approval.mockResolvedValue(false);
    await check();
    expect((await target()).status).toBe("failed");
    expect(runReviewCommand).not.toHaveBeenCalled();
    assertShell.mockImplementation(() => {
      throw new Error("shell denied");
    });
    await expect(check()).rejects.toThrow("shell denied");
    expect(approval).toHaveBeenCalledTimes(1);
  });
  it("rechecks the launch and both active checkouts after approval and before claiming success", async () => {
    await link();
    approval.mockImplementationOnce(async () => {
      preview.id = "restarted";
      return true;
    });
    await check();
    expect(runReviewCommand).not.toHaveBeenCalled();
    expect((await target()).status).toBe("failed");
    runReviewCommand.mockImplementationOnce(async () => {
      clientKey = "edited";
      return { success: true, exitCode: 0 };
    });
    await check();
    expect((await target()).status).toBe("stale");
    expect(rows.get(linksKey(clientId))?.continuity).toBeUndefined();
  });
  it("rejects a stale test plan, an ignored client script or a non-loopback source", async () => {
    await link();
    const { binding } = (await target()).plan!;
    preview.url = "https://example.invalid/";
    await expect(service.check(clientId, apiId, binding, access)).rejects.toThrow("Local preview");
    preview.url = "http://127.0.0.1:4212/";
    manifest.mockResolvedValue(false);
    expect((await target()).plan).toBeUndefined();
    manifest.mockResolvedValue(true);
    preview.id = "restarted";
    await expect(service.check(clientId, apiId, binding, access)).rejects.toThrow("changed");
    expect(approval).not.toHaveBeenCalled();
  });
});
