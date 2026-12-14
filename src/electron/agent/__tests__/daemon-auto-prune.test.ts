import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { SessionRetentionService } from "../../sessions/SessionRetentionService";

// Exercise actual auto-prune wiring without a live daemon, data profile or checkout. The
// method and the daemon helpers it calls are taken from daemon.ts as written.
const AUTO_PRUNE_METHODS = [
  "runSessionAutoPrune",
  "sessionRetentionService",
  "pruneSessionsWithCleanup",
  "runSessionHousekeeping",
] as const;

function autoPrune(bindings: Record<string, unknown>) {
  const file = path.resolve("src/electron/agent/daemon.ts");
  const source = fs.readFileSync(file, "utf8");
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const daemon = ast.statements.find(
    (node) => ts.isClassDeclaration(node) && node.name?.text === "AgentDaemon",
  ) as ts.ClassDeclaration;
  const functions = AUTO_PRUNE_METHODS.map((name) => {
    const method = daemon.members.find(
      (node) => ts.isMethodDeclaration(node) && node.name.getText(ast) === name,
    ) as ts.MethodDeclaration;
    const isAsync = method.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword);
    const params = method.parameters.map((param) => param.getText(ast)).join(", ");
    return `${isAsync ? "async " : ""}function ${name}(${params}) ${method.body!.getText(ast)}`;
  });
  const js = ts.transpileModule(functions.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return vm.runInNewContext(`${js}\n({ ${AUTO_PRUNE_METHODS.join(", ")} })`, bindings) as Record<
    (typeof AUTO_PRUNE_METHODS)[number],
    (...args: unknown[]) => unknown
  >;
}

describe("daemon auto-prune cleanup ordering", () => {
  it.each([false, true])(
    "cleans only a committed deletion (resumed during preparation: %s)",
    async (resume) => {
      const task = {
        id: "task",
        sessionId: "task",
        title: "Task",
        workspaceId: "workspace",
        status: "failed",
        createdAt: 1,
        updatedAt: 1,
        worktreePath: "/synthetic/worktree",
      };
      const tasks = [task];
      const repo = {
        findSessionSummaryTasks: () => tasks,
        findBySessionId: (id: string) => tasks.filter((row) => row.sessionId === id),
        findById: (id: string) => tasks.find((row) => row.id === id),
        deleteIfSessionPrunable: () => {
          if (task.status === "executing") return "active";
          tasks.splice(0);
          return "deleted";
        },
      };
      const metadata = { findBySessionIds: () => new Map(), delete: vi.fn() };
      class Retention extends SessionRetentionService {
        cleanupOrphanedQueuedAttachments() {
          return 0;
        }
      }
      const snapshot = {
        taskId: task.id,
        repoPath: "/synthetic/repo",
        worktreePath: task.worktreePath,
      };
      const cleanupDeletedWorktree = vi.fn(async () => {
        expect(repo.findById(task.id)).toBeUndefined();
      });
      const purgeTaskFiles = vi.fn(async () => undefined);
      const methods = autoPrune({
        loadSessionRetentionSettings: () => ({ autoPrune: { enabled: true, olderThan: "90d" } }),
        saveSessionRetentionSettings: vi.fn(),
        parseSessionRetentionDurationMs: () => 90 * 24 * 60 * 60 * 1000,
        TaskStore: function () {
          return repo;
        },
        TaskSessionMetadataStore: function () {
          return metadata;
        },
        WorkspaceStore: function () {
          return { findAll: () => [] };
        },
        SessionRetentionService: Retention,
        MemoryWorkspacePurgeService: { purgeTaskFiles },
        log: { warn: vi.fn(), info: vi.fn() },
      });
      const forgetUnsavedUntrustedSources = vi.fn();
      await methods.runSessionAutoPrune.call(
        {
          sessionRetentionService: methods.sessionRetentionService,
          pruneSessionsWithCleanup: methods.pruneSessionsWithCleanup,
          forgetUnsavedUntrustedSources,
          dbManager: { getDatabase: () => ({}) },
          workspaceRepo: { findById: () => ({ path: "/synthetic/repo" }) },
          worktreeManager: {
            getWorktreeInfo: async () => {
              // A continuation can run while metadata is being captured.
              await Promise.resolve();
              if (resume) task.status = "executing";
              return snapshot;
            },
            cleanupDeletedWorktree,
            cleanup: () => {
              throw new Error("cleanup must not precede deletion");
            },
          },
        },
        { findSessionUsageEvents: () => [], findByTaskId: () => [] },
      );
      expect(cleanupDeletedWorktree).toHaveBeenCalledTimes(resume ? 0 : 1);
      expect(purgeTaskFiles).toHaveBeenCalledTimes(resume ? 0 : 1);
      // Sources still waiting for the deleted task's record go with it.
      expect(forgetUnsavedUntrustedSources).toHaveBeenCalledTimes(resume ? 0 : 1);
      expect(tasks.length).toBe(resume ? 1 : 0);
    },
  );
});

describe("daemon session housekeeping", () => {
  const day = 24 * 60 * 60 * 1000;
  const housekeeping = (archivedCleanup: Record<string, unknown>) => {
    const settings = { archivedCleanup: { enabled: true, afterDays: 30, ...archivedCleanup } };
    const saveSessionRetentionSettings = vi.fn();
    const methods = autoPrune({
      loadSessionRetentionSettings: () => settings,
      saveSessionRetentionSettings,
      log: { warn: vi.fn(), info: vi.fn() },
    });
    const runSessionCleanup = vi.fn(async () => ({ archived: 0, deleted: 0 }));
    return {
      run: () => methods.runSessionHousekeeping.call({ runSessionCleanup }),
      runSessionCleanup,
      saveSessionRetentionSettings,
    };
  };

  it("doesn't delete archived sessions until the waiting period after turning it on", async () => {
    const recent = housekeeping({ armedAt: Date.now() - 5 * day });
    await recent.run();
    expect(recent.runSessionCleanup).not.toHaveBeenCalled();

    const due = housekeeping({ armedAt: Date.now() - 31 * day });
    await due.run();
    expect(due.runSessionCleanup).toHaveBeenCalledWith({
      archiveAfterDays: undefined,
      deleteArchivedAfterDays: 30,
    });
  });

  it("starts the waiting period when it was never recorded", async () => {
    const unarmed = housekeeping({});
    await unarmed.run();
    expect(unarmed.runSessionCleanup).not.toHaveBeenCalled();
    expect(unarmed.saveSessionRetentionSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        archivedCleanup: expect.objectContaining({ armedAt: expect.any(Number) }),
      }),
    );
  });
});
