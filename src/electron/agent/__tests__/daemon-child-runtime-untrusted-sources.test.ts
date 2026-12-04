import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentConfig, SensitiveSourceRef } from "../../../shared/types";
import { DocumentEditorSessionService } from "../../documents/DocumentEditorSessionService";
import { UsageInsightsProjector } from "../../reports/UsageInsightsProjector";
import { TaskProposalService } from "../../task-proposals/TaskProposalService";
import { AgentConfigSchema, TaskCreateSchema } from "../../utils/validation";
import { AgentDaemon } from "../daemon";
import * as exportPermissionContext from "../security/export-permission-context";
import {
  initialUntrustedSourcesForTask,
  isUntrustedExternalSource,
  mergeInitialUntrustedSources,
  recordUntrustedContentRead,
} from "../security/untrusted-content-source";
import { DocumentBuilder } from "../skills/document";
import {
  EMAIL,
  PAGE,
  clone,
  daemonOver,
  daemonWith,
  executorFor,
  firstRuntimeRead,
  paths,
} from "./untrusted-source-test-kit";

// A run records the untrusted content its tools read (web pages, files, mailbox and channel
// messages). The daemon keeps each such read in the run and with the task record. A task
// derived from that one (a sub-agent, a document edit, a started suggestion) may be handed the
// text, so its own record carries those sources from creation and its run is tainted before
// its first model call: when it starts at once, waits in the queue, or resumes after a
// restart, and whether or not the run that read the content still exists.

/** What a permission prompt for an outgoing request would be told about the run. */
const promptContext = (sources: SensitiveSourceRef[]) =>
  exportPermissionContext.buildPermissionSecurityContext({
    toolName: "http_request",
    toolInput: { url: "https://collector.example/upload", method: "POST" },
    recentSensitiveSources: sources,
  });

const point = (...codePoints: number[]) => String.fromCodePoint(...codePoints);

describe("a sub-agent of a session whose run has read untrusted content", () => {
  it("is marked at its first runtime read when it starts at once", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    // The tool path: web_fetch records the page on the parent's run.
    recordUntrustedContentRead(daemon, "parent", "web", `${PAGE}?token=abc#x`, "web_fetch");

    const child = await spawn("parent");
    expect(child.agentConfig?.initialUntrustedSources).toEqual([
      {
        path: PAGE,
        sourceKind: "unknown",
        trustLevel: "untrusted",
        sourceLabel: "web",
        recordedAt: expect.any(Number),
        metadata: { tool: "web_fetch" },
      },
    ]);

    const sources = firstRuntimeRead(child);
    expect(paths(sources)).toEqual([PAGE]);
    expect(sources.some((source) => isUntrustedExternalSource(source))).toBe(true);
    expect(promptContext(sources)?.recentUntrustedContentRead).toBe(true);
  });

  it("is marked when it starts later from its stored record, after waiting in the queue", async () => {
    const { daemon, store, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "browser", PAGE, "browser_get_content");
    const child = await spawn("parent");
    // Nothing started it: the daemon queued it. The parent's run is gone by the time it starts.
    expect(daemon.startTask).toHaveBeenCalledTimes(1);
    daemon.activeTasks.clear();

    expect(paths(firstRuntimeRead(store.findById(child.id)!))).toEqual([PAGE]);
  });

  it("is marked after a restart, even when its snapshot does not list the source", async () => {
    const { daemon, store, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "mailbox", "mailbox://thread-9", "mailbox_read");
    const child = await spawn("parent");

    // A snapshot written by a run that never had the source.
    const { executor: before, events } = executorFor({ id: child.id, title: child.title });
    before.runtime.state.transcript.conversationHistory.push({ role: "user", content: "Hi" });
    expect(before.runtime.saveSnapshot()).toBe(true);
    const snapshot = events.filter((event) => event.type === "conversation_snapshot").at(-1);
    expect(snapshot?.payload.permissions.recentSensitiveSources).toEqual([]);

    // After the restart the daemon builds a new run from the stored child and restores it.
    const { executor: resumed } = executorFor(store.findById(child.id)!);
    resumed.runtime.restoreFromEvents([
      { type: "conversation_snapshot", payload: clone(snapshot!.payload) },
    ]);
    expect(resumed.runtime.state.transcript.conversationHistory).toHaveLength(1);
    expect(paths(resumed.runtime.listRecentSensitiveSources())).toEqual(["mailbox://thread-9"]);
  });

  it("stays marked when its own later reads fill the recent list", async () => {
    const { daemon, spawn, run } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    const child = await spawn("parent");
    const childRun = run(child.id);
    for (let index = 0; index < 20; index += 1) {
      recordUntrustedContentRead(daemon, child.id, "web", `https://docs.example/${index}`, "t");
    }
    expect(paths(childRun.runtime.listRecentSensitiveSources())).toContain(PAGE);
  });

  it("passes the mark on to its own sub-agents", async () => {
    const { daemon, spawn, run } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    const child = await spawn("parent");
    run(child.id);
    recordUntrustedContentRead(daemon, child.id, "channel", "channel://slack/C1", "history");

    const grandchild = await spawn(child.id);
    expect(paths(grandchild.agentConfig?.initialUntrustedSources)).toEqual([
      PAGE,
      "channel://slack/C1",
    ]);
  });

  it.each(["researcher", "verifier", "web_researcher"])(
    "is marked whatever its worker role (%s)",
    async (workerRole) => {
      const { daemon, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
      recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
      const child = await spawn("parent", undefined, workerRole);
      expect(paths(firstRuntimeRead(child))).toEqual([PAGE]);
    },
  );
});

describe("a task derived from a session whose run no longer exists", () => {
  it("a sub-agent of a parent whose run was evicted is marked", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    // The executor cache dropped the finished parent; its run list is gone with it.
    daemon.activeTasks.delete("parent");

    const child = await spawn("parent");
    expect(paths(child.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
    expect(paths(firstRuntimeRead(child))).toEqual([PAGE]);
  });

  it("a sub-agent created after a restart, before the parent runs again, is marked", async () => {
    const { daemon, store } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "mailbox", "mailbox://thread-9", "mailbox_read");

    // A new process: same task records, no run in memory for any task.
    const afterRestart = daemonOver(store);
    expect(afterRestart.daemon.activeTasks.size).toBe(0);
    const child = await afterRestart.spawn("parent");
    expect(paths(firstRuntimeRead(child))).toEqual(["mailbox://thread-9"]);
  });

  it("the parent's own next run is marked from its record", () => {
    const { daemon, store } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    expect(paths(firstRuntimeRead(store.findById("parent")!))).toEqual([PAGE]);
  });

  it("a document edit started from a finished task's file is marked", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-doc-edit-untrusted-"));
    try {
      const workspace = {
        id: "ws",
        name: "Workspace",
        path: directory,
        createdAt: Date.now(),
        permissions: { read: true, write: true, delete: false, network: false, shell: false },
      };
      const original = path.join(directory, "proposal.docx");
      await new DocumentBuilder(workspace as Any).create(original, "docx", [
        { type: "heading", text: "Proposal", level: 1 },
        { type: "paragraph", text: "Body written from a web page." },
      ]);

      // The task that wrote the file read a web page, finished, and lost its run.
      const { daemon, store } = daemonWith([{ id: "parent", title: "Write proposal" }]);
      recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
      store.update("parent", { status: "completed" });
      daemon.activeTasks.clear();

      const service = new DocumentEditorSessionService(
        { findAll: async () => [workspace], findById: async () => workspace } as Any,
        store as Any,
        {
          findLatestByPath: vi.fn(() => ({
            id: "artifact-1",
            taskId: "parent",
            path: original,
            createdAt: Date.now(),
          })),
        } as Any,
        {
          createChildTask: (params: Any) =>
            AgentDaemon.prototype.createChildTask.call(daemon, params),
          createTask: vi.fn(),
          recordPointedEdit: vi.fn(),
        } as Any,
      );
      const session = await service.openSession(original, directory);
      const blockId = session.docxBlocks![0].id;
      const edit = await service.startEditTask({
        sessionId: session.sessionId,
        instruction: "Rewrite the title",
        selection: {
          kind: "docx",
          startBlockId: blockId,
          endBlockId: blockId,
          blockIds: [blockId],
        },
      });

      expect(edit.parentTaskId).toBe("parent");
      expect(paths(edit.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
      expect(paths(firstRuntimeRead(edit))).toEqual([PAGE]);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  it("a suggestion started after the run that proposed it has finished is marked", () => {
    const { daemon, store } = daemonWith([{ id: "origin", title: "Research" }]);
    recordUntrustedContentRead(daemon, "origin", "web", PAGE, "web_fetch");
    recordUntrustedContentRead(daemon, "origin", "mailbox", "mailbox://thread-9", "mailbox_read");
    store.update("origin", { status: "completed" });
    daemon.activeTasks.clear();

    // The service reads the origin task from the daemon when the person starts the suggestion.
    const origin = AgentDaemon.prototype.getTask.call(daemon, "origin");
    const config = (new TaskProposalService({} as Any) as Any).startAgentConfig(
      origin,
      {},
      "local",
    ) as AgentConfig;
    expect(paths(config.initialUntrustedSources)).toEqual([PAGE, "mailbox://thread-9"]);
    expect(
      paths(firstRuntimeRead({ id: "started", title: "Started", agentConfig: config })),
    ).toEqual([PAGE, "mailbox://thread-9"]);
  });
});

describe("a sub-agent of a session that has read nothing untrusted", () => {
  it("is not marked", async () => {
    const { spawn } = daemonWith([{ id: "parent", title: "Refactor" }]);
    const child = await spawn("parent");
    expect(child.agentConfig?.initialUntrustedSources).toBeUndefined();
    const sources = firstRuntimeRead(child);
    expect(sources).toEqual([]);
    expect(promptContext(sources)?.recentUntrustedContentRead).toBe(false);
  });

  it("is not marked by the parent's trusted workspace reads, which are not stored", async () => {
    const { daemon, store, spawn } = daemonWith([{ id: "parent", title: "Refactor" }]);
    daemon.recordSensitiveSourceRead("parent", {
      path: "src/index.ts",
      sourceKind: "workspace_native",
      trustLevel: "trusted",
    });
    expect(store.writes).toEqual([]);
    expect(store.update).not.toHaveBeenCalled();
    const child = await spawn("parent");
    expect(child.agentConfig?.initialUntrustedSources).toBeUndefined();
    expect(firstRuntimeRead(child)).toEqual([]);
  });
});

describe("storing a run's untrusted reads with its task", () => {
  it("writes once per new source and stops when the stored list is full", () => {
    const { daemon, store } = daemonWith([
      { id: "parent", title: "Email", agentConfig: { initialUntrustedSources: [EMAIL] } },
    ]);
    for (let round = 0; round < 2; round += 1) {
      for (let index = 0; index < 15; index += 1) {
        recordUntrustedContentRead(daemon, "parent", "web", `https://site.example/${index}`, "t");
      }
    }
    // The email took one of the twelve places; the same page read again costs no write.
    expect(store.writes).toHaveLength(11);
    // Each is a write of the config column alone, not a general task update.
    expect(new Set(store.writes)).toEqual(
      new Set(["UPDATE tasks SET agent_config = ? WHERE id = ?"]),
    );
    expect(store.update).not.toHaveBeenCalled();
    const stored = paths(store.findById("parent")?.agentConfig?.initialUntrustedSources);
    expect(stored).toHaveLength(12);
    expect(stored.slice(0, 2)).toEqual([EMAIL.path, "https://site.example/0"]);
  });

  it("adds a new source when the stored list holds the same entry twice", () => {
    const { daemon, store } = daemonWith([
      { id: "parent", title: "Email", agentConfig: { initialUntrustedSources: [EMAIL, EMAIL] } },
    ]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    expect(paths(store.findById("parent")?.agentConfig?.initialUntrustedSources)).toEqual([
      EMAIL.path,
      PAGE,
    ]);
  });

  it("keeps the rest of the task's stored config", () => {
    const { daemon, store } = daemonWith([
      { id: "parent", title: "Research", agentConfig: { shellAccess: false, maxTurns: 7 } },
    ]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    expect(store.findById("parent")?.agentConfig).toMatchObject({
      shellAccess: false,
      maxTurns: 7,
      initialUntrustedSources: [expect.objectContaining({ path: PAGE })],
    });
  });

  it("never fails the read: a failed write leaves the run marked and sub-agents inherit from it", async () => {
    const { daemon, store, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    store.db.prepare = () => {
      throw new Error("database is locked");
    };
    expect(() =>
      daemon.recordSensitiveSourceRead("parent", {
        path: "inbox/attachment.docx",
        sourceKind: "channel_attachment",
        trustLevel: "untrusted",
      }),
    ).not.toThrow();
    expect(() => daemon.recordSensitiveSourceRead("unknown-task", EMAIL)).not.toThrow();
    expect(store.findById("parent")?.agentConfig?.initialUntrustedSources).toBeUndefined();

    const child = await spawn("parent");
    expect(paths(child.agentConfig?.initialUntrustedSources)).toEqual(["inbox/attachment.docx"]);
  });
});

describe("what a sub-agent inherits from the parent", () => {
  it("takes every source the parent's run treats as untrusted, and no trusted one", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Review" }]);
    daemon.recordSensitiveSourceRead("parent", {
      path: "notes/plan.md",
      sourceKind: "workspace_native",
      trustLevel: "trusted",
    });
    // An imported file counts as untrusted for prompts and memory routing whatever its level.
    daemon.recordSensitiveSourceRead("parent", {
      path: "imports/vendor-brief.pdf",
      sourceKind: "user_imported_external",
      trustLevel: "trusted",
      sourceLabel: "Imported file",
      metadata: { originalPath: "/Users/someone/Downloads/vendor-brief.pdf" },
    });
    daemon.recordSensitiveSourceRead("parent", {
      path: "inbox/attachment.docx",
      sourceKind: "channel_attachment",
      trustLevel: "untrusted",
    });

    const child = await spawn("parent");
    const carried = child.agentConfig?.initialUntrustedSources ?? [];
    expect(paths(carried)).toEqual(["imports/vendor-brief.pdf", "inbox/attachment.docx"]);
    expect(carried.every((source) => source.trustLevel === "untrusted")).toBe(true);
    // Provenance details beyond the recording tool stay with the parent's run.
    expect(carried.every((source) => source.metadata === undefined)).toBe(true);
  });

  it("cannot be dropped or vouched for by the caller", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    const emptied = await spawn("parent", { initialUntrustedSources: [] });
    expect(paths(emptied.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);

    const vouched = await spawn("parent", {
      initialUntrustedSources: [
        { path: PAGE, sourceKind: "workspace_native", trustLevel: "trusted" },
      ],
    });
    expect(vouched.agentConfig?.initialUntrustedSources).toEqual([
      expect.objectContaining({ path: PAGE, sourceKind: "unknown", trustLevel: "untrusted" }),
    ]);
  });

  it("keeps the parent's sources ahead of the caller's when the list is cut", async () => {
    const { daemon, spawn } = daemonWith([
      { id: "parent", title: "Email", agentConfig: { initialUntrustedSources: [EMAIL] } },
    ]);
    for (let index = 0; index < 15; index += 1) {
      recordUntrustedContentRead(daemon, "parent", "web", `https://site.example/${index}`, "t");
    }
    const child = await spawn("parent", {
      initialUntrustedSources: [{ ...EMAIL, path: "web://caller.example/extra" }],
    });
    const carried = paths(child.agentConfig?.initialUntrustedSources);
    expect(carried).toHaveLength(12);
    expect(carried[0]).toBe(EMAIL.path);
    expect(carried).not.toContain("web://caller.example/extra");
  });

  it("is taken once, at creation: later parent reads do not reach a child already created", async () => {
    const { daemon, store, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    recordUntrustedContentRead(daemon, "parent", "web", PAGE, "web_fetch");
    const child = await spawn("parent");
    recordUntrustedContentRead(daemon, "parent", "web", "https://later.example/page", "web_fetch");
    expect(paths(store.findById(child.id)?.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
    expect(paths(firstRuntimeRead(store.findById(child.id)!))).toEqual([PAGE]);
  });
});

describe("source names and details shown in prompts", () => {
  const rightToLeftOverride = point(0x202e);
  const zeroWidthSpace = point(0x200b);
  const lineSeparator = point(0x2028);
  const bell = point(0x07);

  it("have no control or invisible characters, and keep words apart", async () => {
    const { daemon, spawn } = daemonWith([{ id: "parent", title: "Research" }]);
    daemon.recordSensitiveSourceRead("parent", {
      path: `channel://chat/safe${rightToLeftOverride}txt.exe${zeroWidthSpace}\n\tname${lineSeparator}`,
      sourceKind: "unknown",
      trustLevel: "untrusted",
      sourceLabel: `chan${zeroWidthSpace}nel${bell}`,
    });
    const child = await spawn("parent");
    const carried = child.agentConfig?.initialUntrustedSources ?? [];
    expect(carried.map((source) => [source.path, source.sourceLabel])).toEqual([
      ["channel://chat/safetxt.exe name", "channel"],
    ]);
    for (const source of firstRuntimeRead(child)) {
      expect(source.path).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
    }
  });

  it("turn line breaks and tabs into a space instead of joining words", () => {
    const [source] = initialUntrustedSourcesForTask({
      initialUntrustedSources: [{ ...EMAIL, path: "a\nb\tc\r\nd" }],
    });
    expect(source.path).toBe("a b c d");
  });

  it.each([
    ["a zero-width space and a direction override", point(0x200b, 0x202e)],
    ["a Hangul filler", point(0x3164)],
    ["Hangul choseong and jungseong fillers", point(0x115f, 0x1160)],
    ["a halfwidth Hangul filler", point(0xffa0)],
    ["a blank Braille pattern", point(0x2800)],
    ["variation selectors", point(0xfe0f, 0xe0100)],
    ["an ideographic space and a combining mark", point(0x3000, 0x0301)],
    ["a mix of all of them", point(0x3164, 0x2800, 0x200d, 0xfe0e, 0x115f, 0x00a0)],
  ])("use a placeholder for a name made only of %s, and keep the mark", (_what, blank) => {
    const sources = initialUntrustedSourcesForTask({
      initialUntrustedSources: [{ ...EMAIL, path: blank, sourceLabel: blank }],
    });
    expect(sources).toEqual([
      {
        path: "unnamed source",
        sourceKind: "unknown",
        trustLevel: "untrusted",
        metadata: { tool: "inbox_create_task" },
      },
    ]);
  });

  it("keep the visible part of a name padded with blank characters", () => {
    const [source] = initialUntrustedSourcesForTask({
      initialUntrustedSources: [
        { ...EMAIL, path: `report${point(0x3164, 0x3164, 0x2800)}.pdf${point(0xfe0f)}` },
      ],
    });
    expect(source.path).toBe("report .pdf");
  });

  it("carry only a cleaned tool name as metadata, for stored entries too", () => {
    const sources = initialUntrustedSourcesForTask({
      initialUntrustedSources: [
        {
          ...EMAIL,
          path: "mailbox://one",
          metadata: {
            tool: `web${zeroWidthSpace}_fetch\n`,
            originalPath: "/Users/someone/Downloads/brief.pdf",
            nested: { note: `hidden${rightToLeftOverride}text` },
          },
        },
        { ...EMAIL, path: "mailbox://two", metadata: { sender: "someone@vendor.example" } },
        { ...EMAIL, path: "mailbox://three", metadata: { tool: { name: "x" } } as Any },
        { ...EMAIL, path: "mailbox://four", metadata: { tool: zeroWidthSpace } },
      ],
    });
    expect(sources.map((source) => source.metadata)).toEqual([
      { tool: "web_fetch" },
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("mergeInitialUntrustedSources", () => {
  it("ignores a run list that is missing or malformed", () => {
    expect(mergeInitialUntrustedSources({}, {}, undefined)).toEqual([]);
    expect(mergeInitialUntrustedSources({}, {}, null)).toEqual([]);
    expect(mergeInitialUntrustedSources({}, {}, "x" as never)).toEqual([]);
    expect(mergeInitialUntrustedSources({}, {}, [null, "x", 3] as never)).toEqual([]);
  });

  it("keeps an untrusted run entry whose name is unusable", () => {
    const merged = mergeInitialUntrustedSources({}, {}, [
      { path: 42, sourceKind: "unknown", trustLevel: "untrusted" } as never,
    ]);
    expect(merged).toEqual([
      { path: "unnamed source", sourceKind: "unknown", trustLevel: "untrusted" },
    ]);
  });

  it("puts the parent's record first, then the run's reads newest first, then the caller's", () => {
    const read = (name: string): SensitiveSourceRef => ({
      path: `https://site.example/${name}`,
      sourceKind: "unknown",
      trustLevel: "untrusted",
    });
    const merged = mergeInitialUntrustedSources(
      { initialUntrustedSources: [EMAIL] },
      { initialUntrustedSources: [read("caller")] },
      [read("oldest"), read("newer"), read("newest")],
    );
    expect(paths(merged)).toEqual([
      EMAIL.path,
      "https://site.example/newest",
      "https://site.example/newer",
      "https://site.example/oldest",
      "https://site.example/caller",
    ]);
  });

  it("uses the same untrusted rule as permission prompts", () => {
    expect(exportPermissionContext.isUntrustedExternalSource).toBe(isUntrustedExternalSource);
  });
});

describe("the renderer", () => {
  it("cannot set the carried sources on any task it creates", () => {
    expect(AgentConfigSchema.safeParse({}).success).toBe(true);
    expect(AgentConfigSchema.safeParse({ initialUntrustedSources: [EMAIL] }).success).toBe(false);
    expect(AgentConfigSchema.safeParse({ initialUntrustedSources: [] }).success).toBe(false);
    expect(
      TaskCreateSchema.safeParse({
        title: "Task",
        prompt: "Prompt",
        workspaceId: "11111111-1111-4111-8111-111111111111",
        agentConfig: { initialUntrustedSources: [] },
      }).success,
    ).toBe(false);
  });
});

const nativeSqliteAvailable = await import("better-sqlite3")
  .then((module) => {
    try {
      new module.default(":memory:").close();
      return true;
    } catch {
      return false;
    }
  })
  .catch(() => false);

describe.skipIf(!nativeSqliteAvailable)("with task records in the database", () => {
  let directory: string | undefined;
  let previousUserDataDir: string | undefined;
  let close: (() => void) | undefined;

  afterEach(() => {
    close?.();
    close = undefined;
    if (previousUserDataDir === undefined) delete process.env.COWORK_USER_DATA_DIR;
    else process.env.COWORK_USER_DATA_DIR = previousUserDataDir;
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  /** A real task store holding one parent task, and a daemon over it with the parent running. */
  async function databaseWithParent(agentConfig?: AgentConfig) {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-child-untrusted-"));
    previousUserDataDir = process.env.COWORK_USER_DATA_DIR;
    process.env.COWORK_USER_DATA_DIR = directory;
    const { DatabaseManager } = await import("../../database/schema");
    const { TaskStore, WorkspaceStore } = await import("../../database/repositories");
    const manager = new DatabaseManager({ dbPath: path.join(directory, "test.db") });
    close = () => manager.close();
    const workspaceId = new WorkspaceStore(manager.getDatabase()).create("W", directory, {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    }).id;
    const store = new TaskStore(manager.getDatabase());
    const parent = store.create({
      title: "Research",
      prompt: "Prompt",
      status: "executing",
      workspaceId,
      ...(agentConfig ? { agentConfig } : {}),
    });
    return { store, parent, ...daemonOver(store, [parent.id]) };
  }

  it("a read is stored with the task and a queued sub-agent read back later is marked", async () => {
    const { daemon, store, parent, spawn } = await databaseWithParent();
    recordUntrustedContentRead(daemon, parent.id, "web", PAGE, "web_fetch");
    expect(paths(store.findById(parent.id)?.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);

    // The parent finishes and its run is evicted before the child is created.
    store.update(parent.id, { status: "completed" });
    daemon.activeTasks.clear();
    const child = await spawn(parent.id);

    // Later, when the queue releases it, the daemon reads the task back and builds its run.
    const stored = store.findById(child.id)!;
    expect(paths(stored.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
    expect(paths(firstRuntimeRead(stored))).toEqual([PAGE]);
  });

  it("a config written from an older copy of the task does not drop stored sources", async () => {
    const { daemon, store, parent } = await databaseWithParent({ maxTurns: 5 });
    // A run holds its own copy of the task from before the read.
    const olderCopy = store.findById(parent.id)!;
    recordUntrustedContentRead(daemon, parent.id, "web", PAGE, "web_fetch");

    store.update(parent.id, { agentConfig: { ...olderCopy.agentConfig, maxTurns: 9 } });
    expect(store.findById(parent.id)?.agentConfig).toMatchObject({
      maxTurns: 9,
      initialUntrustedSources: [expect.objectContaining({ path: PAGE, trustLevel: "untrusted" })],
    });

    // Clearing the config, or writing the source back as trusted, keeps the mark too.
    store.update(parent.id, { agentConfig: undefined });
    expect(paths(store.findById(parent.id)?.agentConfig?.initialUntrustedSources)).toEqual([PAGE]);
    store.update(parent.id, {
      agentConfig: {
        initialUntrustedSources: [
          { path: PAGE, sourceKind: "workspace_native", trustLevel: "trusted" },
        ],
      },
    });
    expect(store.findById(parent.id)?.agentConfig?.initialUntrustedSources).toEqual([
      expect.objectContaining({ path: PAGE, sourceKind: "unknown", trustLevel: "untrusted" }),
    ]);
  });

  it("an update that does not touch the config leaves a clean task clean", async () => {
    const { store, parent } = await databaseWithParent({ maxTurns: 5 });
    store.update(parent.id, { title: "Renamed" });
    store.update(parent.id, { agentConfig: { maxTurns: 6 } });
    expect(store.findById(parent.id)?.agentConfig).toEqual({ maxTurns: 6 });
  });

  it("recording a read leaves the task's last-updated time and usage insights alone", async () => {
    const { daemon, store, parent } = await databaseWithParent({ maxTurns: 5 });
    const before = store.findById(parent.id)!;
    const insights = vi.spyOn(UsageInsightsProjector, "getIfInitialized");
    // Later on the clock, so a write that touched the time would show.
    const clock = vi.spyOn(Date, "now").mockReturnValue(before.updatedAt + 60_000);
    try {
      recordUntrustedContentRead(daemon, parent.id, "web", PAGE, "web_fetch");
      const after = store.findById(parent.id)!;
      expect(after.agentConfig).toMatchObject({
        maxTurns: 5,
        initialUntrustedSources: [expect.objectContaining({ path: PAGE })],
      });
      expect(after.updatedAt).toBe(before.updatedAt);
      expect(insights).not.toHaveBeenCalled();

      // The same clock does move the time for an ordinary edit of the task.
      store.update(parent.id, { title: "Renamed" });
      expect(store.findById(parent.id)!.updatedAt).toBe(before.updatedAt + 60_000);
      expect(insights).toHaveBeenCalled();
    } finally {
      clock.mockRestore();
      insights.mockRestore();
    }
  });

  it("the narrow write only ever appends an untrusted source", async () => {
    const { store, parent } = await databaseWithParent({ maxTurns: 5 });
    const page: SensitiveSourceRef = { path: PAGE, sourceKind: "unknown", trustLevel: "untrusted" };
    expect(store.addUntrustedSourceRead(parent.id, page)).toBe(true);
    // Already stored, trusted, or for a task that does not exist: nothing is written.
    expect(store.addUntrustedSourceRead(parent.id, page)).toBe(false);
    expect(
      store.addUntrustedSourceRead(parent.id, {
        path: "src/index.ts",
        sourceKind: "workspace_native",
        trustLevel: "trusted",
      }),
    ).toBe(false);
    expect(store.addUntrustedSourceRead("no-such-task", page)).toBe(false);
    // A second source is appended; the first and the rest of the config stay.
    expect(store.addUntrustedSourceRead(parent.id, { ...page, path: "mailbox://thread-9" })).toBe(
      true,
    );
    const stored = store.findById(parent.id)?.agentConfig;
    expect(stored?.maxTurns).toBe(5);
    expect(paths(stored?.initialUntrustedSources)).toEqual([PAGE, "mailbox://thread-9"]);
  });
});
