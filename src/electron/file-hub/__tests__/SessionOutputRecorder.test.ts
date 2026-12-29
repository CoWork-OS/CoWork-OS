import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Artifact, Task, TaskEvent, Workspace } from "../../../shared/types";
import { mayEndTurn, SessionOutputRecorder } from "../SessionOutputRecorder";

const STARTED = Date.now() - 60_000;

describe("SessionOutputRecorder", () => {
  let root: string;
  let task: Task;
  let events: TaskEvent[];
  let saved: Artifact[];
  let recorder: SessionOutputRecorder;

  beforeEach(async () => {
    root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "cowork-session-outputs-")));
    task = {
      id: "t1",
      status: "completed",
      createdAt: STARTED,
      completedAt: STARTED + 30_000,
    } as Task;
    events = [];
    saved = [];
    const workspace = {
      id: "w1",
      path: root,
      permissions: { read: true, write: true, delete: false, shell: true, network: false },
    } as Workspace;
    recorder = new SessionOutputRecorder({
      getTask: (id) => (id === task.id ? task : undefined),
      getWorkspace: () => workspace,
      getEvents: (_id, types, limit) => {
        const found = events.filter(({ type }) => types.includes(type));
        return limit ? found.slice(-limit) : found;
      },
      artifacts: {
        create: async (artifact) => {
          const created = { ...artifact, id: `a${saved.length + 1}` };
          saved.push(created);
          return created;
        },
        findByTaskId: async (id) => saved.filter(({ taskId }) => taskId === id),
        move: async ({ from, to }) => {
          for (const entry of saved) if (entry.path === from) entry.path = to;
        },
        findLatestByPath: async (file) => saved.filter((entry) => entry.path === file).at(-1),
      },
    });
  });
  afterEach(async () => {
    recorder.stop();
    vi.useRealTimers();
    await fs.rm(root, { recursive: true, force: true });
  });

  const write = async (name: string, content = name) => {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.writeFile(path.join(root, name), content);
  };
  const say = (type: string, payload: Record<string, unknown>, timestamp = STARTED + 1_000) =>
    events.push({ id: `e${events.length}`, taskId: "t1", type, payload, timestamp } as TaskEvent);
  const names = () => saved.map((entry) => path.relative(root, entry.path));

  it("saves a document that a tool only mentioned, with what the Library needs", async () => {
    await write("report.docx", "text");
    say("file_created", { path: "report.docx", type: "document" });
    expect(await recorder.record("t1")).toBe(true);
    expect(saved).toEqual([
      {
        id: "a1",
        taskId: "t1",
        path: path.join(root, "report.docx"),
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        sha256: createHash("sha256").update("text").digest("hex"),
        size: 4,
        createdAt: STARTED + 30_001,
      },
    ]);
  });

  it("dates files after the run, so a chat channel is not sent them", async () => {
    await write("notes.md");
    say("file_created", { path: "notes.md" });
    await recorder.record("t1");
    // `sendTaskArtifacts` leaves out what is newer than the end of the run.
    expect(saved[0].createdAt).toBeGreaterThan(task.completedAt!);
  });

  it("keeps the time of a file from an earlier run", async () => {
    await write("notes.md");
    task.runId = "run-2";
    say("file_created", { path: "notes.md", taskRunId: "t1" });
    await recorder.record("t1");
    expect(saved[0].createdAt).toBe(STARTED + 1_000);
  });

  it("saves a file again only when a later turn changed it", async () => {
    await write("notes.md", "one");
    say("file_created", { path: "notes.md" });
    await recorder.record("t1");
    await recorder.record("t1");
    expect(saved).toHaveLength(1);

    say("file_modified", { path: "notes.md" }, STARTED + 40_000);
    task.completedAt = STARTED + 50_000;
    await recorder.record("t1");
    expect(saved).toHaveLength(1);

    await write("notes.md", "two");
    await recorder.record("t1");
    expect(saved).toHaveLength(2);
  });

  it("adds nothing to what a tool registered itself", async () => {
    await write("shot.png");
    say("file_created", { path: "shot.png" });
    saved.push({
      id: "own",
      taskId: "t1",
      path: path.join(root, "shot.png"),
      createdAt: STARTED + 1_002,
    } as Artifact);
    await recorder.record("t1");
    expect(saved).toHaveLength(1);
  });

  it("leaves out files that are gone, empty or a link to somewhere else", async () => {
    const outside = path.join(os.tmpdir(), `cowork-outside-${process.pid}.pdf`);
    await fs.writeFile(outside, "secret");
    await fs.symlink(outside, path.join(root, "link.pdf"));
    await write("empty.md", "");
    for (const file of ["gone.pdf", "link.pdf", "empty.md"]) say("file_created", { path: file });
    await recorder.record("t1");
    await fs.rm(outside);
    expect(saved).toEqual([]);
  });

  it("waits for a session at work and ignores a temporary one", async () => {
    await write("notes.md");
    say("file_created", { path: "notes.md" });
    task.status = "executing";
    expect(await recorder.record("t1")).toBe(false);
    task.status = "completed";
    task.agentConfig = { temporary: true } as Task["agentConfig"];
    expect(await recorder.record("t1")).toBe(true);
    expect(saved).toEqual([]);
  });

  it("keeps a saved file that a later turn renames as one file", async () => {
    await write("draft.docx");
    say("file_created", { path: "draft.docx" });
    await recorder.record("t1");
    await fs.rename(path.join(root, "draft.docx"), path.join(root, "final.docx"));
    const renamed = { action: "rename", from: "draft.docx", to: "final.docx" };
    say("file_modified", renamed, STARTED + 40_000);
    await recorder.record("t1");
    expect(names()).toEqual(["final.docx"]);

    // A new file under the old name is not the renamed one, even when it is gone again.
    await write("draft.docx", "another");
    say("file_created", { path: "draft.docx" }, STARTED + 50_000);
    await recorder.record("t1");
    await fs.rm(path.join(root, "draft.docx"));
    await recorder.record("t1");
    expect(names()).toEqual(["final.docx", "draft.docx"]);
  });

  it("finds what a command made in a turn that a queued message followed at once", async () => {
    say("user_message", { message: "Export the venues" }, STARTED);
    say("tool_call", { tool: "run_command" });
    await write("out/venues.csv");
    say("assistant_message", { message: "They are in `out/venues.csv`." }, STARTED + 2_000);
    say("user_message", { message: "Now say hello" }, STARTED + 3_000);
    task.status = "executing";
    expect(await recorder.record("t1", { turnEndedAt: STARTED + 2_500 })).toBe(false);
    say("assistant_message", { message: "Hello." }, STARTED + 4_000);
    task.status = "completed";
    await recorder.record("t1", { turnEndedAt: STARTED + 4_500 });
    expect(names()).toEqual(["out/venues.csv"]);
  });

  it("waits for a paused session only when a chat channel would be sent its files", async () => {
    await write("notes.md");
    say("file_created", { path: "notes.md" });
    task.status = "paused";
    task.completedAt = undefined;
    task.agentConfig = { originChannel: "telegram" };
    expect(await recorder.record("t1")).toBe(false);
    expect(saved).toEqual([]);
    task.agentConfig = {};
    expect(await recorder.record("t1")).toBe(true);
    expect(names()).toEqual(["notes.md"]);
  });

  it("saves what a command made when the answer names it", async () => {
    await write("out/budget.xlsx");
    await write("out/rows.csv");
    say("user_message", { message: "Make the budget" });
    say("tool_call", { tool: "run_command", input: { command: "python make.py" } });
    say("assistant_message", { message: "The budget is in `out/budget.xlsx`." });
    await recorder.record("t1");
    expect(names()).toEqual([]);
    await recorder.record("t1", { turnEndedAt: Date.now() });
    expect(names()).toEqual([path.join("out", "budget.xlsx")]);
    await recorder.record("t1", { turnEndedAt: Date.now() });
    expect(saved).toHaveLength(1);
  });

  it("does not take a file that is only mentioned, or that no command could have made", async () => {
    await write("old.pdf");
    const before = new Date(STARTED - 3_600_000);
    await fs.utimes(path.join(root, "old.pdf"), before, before);
    await write("new.pdf");
    say("assistant_message", { message: "See old.pdf and new.pdf." });
    await recorder.record("t1", { turnEndedAt: Date.now() });
    expect(saved).toEqual([]);
    say("tool_call", { tool: "run_command" });
    await recorder.record("t1", { turnEndedAt: Date.now() });
    expect(names()).toEqual(["new.pdf"]);
  });

  it("leaves a file with the sub-agent that made it", async () => {
    await write("part.pdf");
    say("tool_call", { tool: "run_command" });
    say("assistant_message", { message: "part.pdf is ready." });
    const child = { path: path.join(root, "part.pdf"), createdAt: STARTED + 5_000 };
    saved.push({ id: "child", taskId: "t2", ...child } as Artifact);
    await recorder.record("t1", { turnEndedAt: Date.now() });
    expect(saved).toHaveLength(1);
  });

  it("catches up on earlier sessions, and comes back for one still at work", async () => {
    await write("notes.md");
    say("file_created", { path: "notes.md" });
    let until = 0;
    const store = {
      tasksWithFilesSince: vi.fn(async (since: number) =>
        since < STARTED + 1_000 ? [{ taskId: "t1", first: STARTED + 1_000 }] : [],
      ),
      get: async () => until,
      set: async (value: number) => {
        until = value;
      },
    };
    task.status = "executing";
    await recorder.recordMissed(store);
    expect(until).toBe(STARTED + 999);
    task.status = "interrupted";
    await recorder.recordMissed(store);
    expect(names()).toEqual(["notes.md"]);
    expect(until).toBeGreaterThan(STARTED + 1_000);
    await recorder.recordMissed(store);
    expect(saved).toHaveLength(1);
  });

  it("records once for the several events that end a turn, and not after a stop", async () => {
    vi.useFakeTimers();
    const record = vi.spyOn(recorder, "record").mockResolvedValue(true);
    recorder.recordSoon("t1");
    recorder.recordSoon("t1");
    vi.advanceTimersByTime(1_000);
    expect(record).toHaveBeenCalledTimes(1);
    recorder.recordSoon("t1");
    recorder.stop();
    vi.advanceTimersByTime(5_000);
    expect(record).toHaveBeenCalledTimes(1);
  });
});

it("knows which events can end a turn", () => {
  expect(mayEndTurn("task_completed", {})).toBe(true);
  expect(mayEndTurn("task_status", { status: "failed" })).toBe(true);
  expect(mayEndTurn("task_status", { status: "executing" })).toBe(false);
  expect(mayEndTurn("file_created", { path: "a.md" })).toBe(false);
});
