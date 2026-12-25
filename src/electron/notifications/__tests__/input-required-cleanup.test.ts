import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import { attachInputRequiredCleanup, clearEndedInputNotices } from "../input-required-cleanup";
import { NotificationService, type NotificationEvent } from "../service";

describe("input-required cleanup", () => {
  let directory: string;
  let events: NotificationEvent[];
  let service: NotificationService;
  let tasks: Map<string, Task>;
  let daemon: EventEmitter & { getTask(id: string): Task | undefined };
  const reportError = vi.fn();

  const setTask = (id: string, status: Task["status"], extra: Partial<Task> = {}) =>
    tasks.set(id, { id, status, ...extra } as Task);
  const ask = (taskId: string) =>
    service.add({ type: "input_required", title: "Input needed", message: "Which one?", taskId });
  /** Titles left in the inbox once every queued change has settled. */
  const left = async () => {
    await service.markRead("nothing");
    return service.list().map((item) => `${item.title}:${item.taskId}`);
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-input-cleanup-"));
    events = [];
    service = new NotificationService({
      storePath: path.join(directory, "notifications.json"),
      onEvent: (event) => events.push(event),
    });
    tasks = new Map();
    daemon = Object.assign(new EventEmitter(), { getTask: (id: string) => tasks.get(id) });
    reportError.mockReset();
    attachInputRequiredCleanup({ daemon, notifications: service, reportError });
  });
  afterEach(() => {
    expect(reportError).not.toHaveBeenCalled();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it.each([
    "approval_granted",
    "approval_denied",
    "input_request_resolved",
    "input_request_dismissed",
    "task_resumed",
    "task_completed",
    "task_cancelled",
  ])("removes the task's notice on %s and leaves other tasks alone", async (name) => {
    const notice = await ask("one");
    await ask("two");
    daemon.emit(name, { taskId: "one", payload: {} });

    expect(await left()).toEqual(["Input needed:two"]);
    expect(events.at(-1)).toMatchObject({ type: "removed", notification: { id: notice.id } });
  });

  it("keeps the notice that says the task finished", async () => {
    await ask("one");
    await service.add({
      type: "task_completed",
      title: "Finished",
      message: "Done",
      taskId: "one",
    });
    daemon.emit("task_completed", { taskId: "one" });
    expect(await left()).toEqual(["Finished:one"]);
  });

  it("reads the status from both event shapes and ignores a task still at work", async () => {
    await ask("one");
    await ask("two");
    daemon.emit("task_status", { taskId: "one", payload: { status: "executing" } });
    daemon.emit("task_status", { taskId: "two", status: "blocked" });
    expect(await left()).toHaveLength(2);
    daemon.emit("task_status", { taskId: "one", payload: { status: "failed" } });
    daemon.emit("task_status", { taskId: "two", status: "cancelled" });
    expect(await left()).toEqual([]);
  });

  it("keeps the notice when a turn ended by asking something new", async () => {
    setTask("one", "paused");
    await ask("one");
    daemon.emit("follow_up_completed", { taskId: "one" });
    expect(await left()).toHaveLength(1);
    setTask("one", "completed");
    daemon.emit("follow_up_completed", { taskId: "one" });
    expect(await left()).toEqual([]);
  });

  it("drops a notice raised after the answer, until the task asks again", async () => {
    daemon.emit("approval_requested", { taskId: "one" });
    daemon.emit("approval_granted", { taskId: "one" });
    await ask("one");
    expect(await left()).toEqual([]);
    expect(events).toEqual([]);

    daemon.emit("input_request_created", { taskId: "one" });
    await ask("one");
    expect(await left()).toEqual(["Input needed:one"]);
  });

  it("keeps the notice while another request of the task is open", async () => {
    daemon.emit("approval_requested", { taskId: "one", payload: { approval: { id: "a" } } });
    daemon.emit("input_request_created", { taskId: "one", request: { id: "q" } });
    await ask("one");
    daemon.emit("approval_requested", {
      taskId: "one",
      payload: { approval: { id: "auto" }, autoApproved: true },
    });
    daemon.emit("approval_granted", { taskId: "one", payload: { approvalId: "auto" } });
    daemon.emit("approval_granted", { taskId: "one", payload: { approvalId: "a" } });
    daemon.emit("task_resumed", { taskId: "one", payload: {} });
    expect(await left()).toHaveLength(1);

    daemon.emit("input_request_resolved", { taskId: "one", requestId: "q" });
    expect(await left()).toEqual([]);
  });

  it("forgets the open requests of a task that ended", async () => {
    daemon.emit("approval_requested", { taskId: "one", payload: { approval: { id: "a" } } });
    daemon.emit("task_cancelled", { taskId: "one" });
    daemon.emit("task_paused", { taskId: "one", payload: {} });
    await ask("one");
    daemon.emit("task_resumed", { taskId: "one" });
    expect(await left()).toEqual([]);
  });

  it("clears notices of tasks that ended or were deleted while the app was closed", async () => {
    setTask("failed", "failed");
    setTask("waiting", "paused", { terminalStatus: "needs_user_action" });
    for (const id of ["failed", "deleted", "waiting"]) await ask(id);
    await clearEndedInputNotices({ notifications: service, findTask: (id) => tasks.get(id) });
    expect(await left()).toEqual(["Input needed:waiting"]);
  });
});
