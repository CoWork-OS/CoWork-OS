import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchExternal, withExternalAction } from "../../agent/runtime/external-action";
import { ToolAttemptTracker, type ToolAttemptPersistence } from "../../agent/runtime/tool-attempts";
import * as pause from "../../mcp/connector-pause";
import { allowSlowDisk, missDeadline } from "../../mcp/__tests__/helpers/miss-deadline";
import { TaskStore, WorkspaceStore } from "../repositories";
import { DatabaseManager } from "../schema";
import { ToolAttemptStore } from "../tool-attempt-sql";

describe("a task whose command missed the pause journal's deadline", () => {
  let directory: string;
  let previousUserDataDir: string | undefined;
  let manager: DatabaseManager;
  let journal: pause.ConnectorPauseStore;
  let sent: string[];
  let run: (command: string, tool?: string) => Promise<unknown>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "missed-handoff-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    manager = new DatabaseManager({ dbPath: join(directory, "test.db") });
    const db = manager.getDatabase();
    const workspaceId = new WorkspaceStore(db).create("Workspace", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: true,
    }).id;
    const task = new TaskStore(db).create({
      title: "Build",
      prompt: "Build it",
      status: "executing",
      workspaceId,
    });
    journal = new pause.ConnectorPauseStore(join(directory, "pause.db"));
    allowSlowDisk(journal);
    vi.spyOn(pause, "connectorPauseStore").mockReturnValue(journal);
    const ledger = new ToolAttemptStore(db);
    const tracker = new ToolAttemptTracker(
      {
        begin: async (input: Parameters<ToolAttemptStore["begin"]>[0]) => ledger.begin(input),
        finish: async (...args: Parameters<ToolAttemptStore["finish"]>) => ledger.finish(...args),
      } as unknown as ToolAttemptPersistence,
      task.id,
      task.runId,
    );
    sent = [];
    run = (command, tool = "run_command") =>
      tracker.dispatch(
        tool,
        { command },
        {},
        () =>
          withExternalAction({ workspaceId, taskId: task.id, tool, route: "shell" }, async () => {
            dispatchExternal(() => sent.push(command));
            return { success: true, exitCode: 0 };
          }),
        (value) => value,
      );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    journal.close();
    manager.close();
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(["revision", "check", "acquire"])(
    "runs later commands when the %s before the handoff was missed",
    async (op) => {
      missDeadline(journal, op);
      await expect(run("make")).rejects.toThrow(/was not started/);
      expect(sent).toEqual([]);
      await run("ls");
      await run("make");
      expect(sent).toEqual(["ls", "make"]);
    },
  );

  it.each(["release", "finish"])(
    "keeps the command unresolved when the %s after the handoff was missed",
    async (op) => {
      missDeadline(journal, op);
      await expect(run("make")).rejects.toThrow(/Outcome unknown/);
      await expect(run("make")).rejects.toThrow(/outstanding change/);
      expect(sent).toEqual(["make"]);
    },
  );

  it("leaves a tool that may act before its first handoff unresolved", async () => {
    missDeadline(journal, "acquire");
    await expect(run("open", "computer_environment")).rejects.toThrow(/Outcome unknown/);
    expect(sent).toEqual([]);
  });
});
