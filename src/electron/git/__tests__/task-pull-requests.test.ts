import { describe, expect, it, vi } from "vitest";
import { PULL_REQUEST_SCAN_MAX_EVENTS, TaskPullRequestIndex } from "../task-pull-requests";

const URL_42 = "https://github.com/acme/widgets/pull/42";

/** In whatever order the repository returns them; `seq` puts them back in order. */
function eventsOpening(url: string, toolUseId = "t1", seq = 1) {
  return [
    {
      type: "timeline_step_finished",
      legacyType: "tool_result",
      seq: seq + 1,
      payload: { tool: "run_command", toolUseId, result: { stdout: `${url}\n`, exitCode: 0 } },
    },
    {
      type: "tool_call",
      seq,
      payload: { tool: "run_command", toolUseId, input: { command: "gh pr create --fill" } },
    },
  ];
}

function setup(events: unknown[] = eventsOpening(URL_42)) {
  let now = 1000;
  const readToolEvents = vi.fn(async () => events as never[]);
  const read = vi.fn(async () => ({ ok: false as const, reason: "failed" as const, message: "x" }));
  const index = new TaskPullRequestIndex({ readToolEvents, reader: { read }, now: () => now });
  return { index, readToolEvents, read, tick: (ms: number) => (now += ms) };
}

describe("TaskPullRequestIndex", () => {
  it("lists what the session opened from its newest tool events, in order", async () => {
    const { index, readToolEvents } = setup();
    expect(await index.list("task-1")).toEqual([
      { url: URL_42, owner: "acme", repo: "widgets", number: 42 },
    ]);
    expect(readToolEvents).toHaveBeenCalledWith(
      "task-1",
      ["tool_call", "tool_result"],
      PULL_REQUEST_SCAN_MAX_EVENTS,
    );
  });

  it("reuses a recent list, and reads again once it's old", async () => {
    const { index, readToolEvents, tick } = setup();
    await index.list("task-1");
    await index.list("task-1");
    expect(readToolEvents).toHaveBeenCalledTimes(1);
    tick(10_000);
    await index.list("task-1");
    expect(readToolEvents).toHaveBeenCalledTimes(2);
  });

  it("reads status only for a pull request the session opened", async () => {
    const { index, read } = setup();
    await index.status("task-1", URL_42, true);
    expect(read).toHaveBeenCalledWith(expect.objectContaining({ number: 42 }), { force: true });
    await expect(index.status("task-1", "https://github.com/acme/widgets/pull/7")).rejects.toThrow(
      "didn't open",
    );
    await expect(index.status("task-1", "https://example.com/pull/1")).rejects.toThrow(
      "Invalid pull request URL",
    );
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("looks again when asked about a pull request opened since the last read", async () => {
    const events: unknown[] = [];
    const { index, readToolEvents, read, tick } = setup(events);
    expect(await index.list("task-1")).toEqual([]);
    events.push(...eventsOpening(URL_42));
    tick(3_000);
    await index.status("task-1", URL_42);
    expect(readToolEvents).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("shares one scan between callers and re-reads a session at most every 3 seconds", async () => {
    const { index, readToolEvents, tick } = setup();
    await Promise.all([index.list("task-1"), index.list("task-1", { fresh: true })]);
    expect(readToolEvents).toHaveBeenCalledTimes(1);
    await index.list("task-1", { fresh: true });
    expect(readToolEvents).toHaveBeenCalledTimes(1);
    tick(3_000);
    await index.list("task-1", { fresh: true });
    expect(readToolEvents).toHaveBeenCalledTimes(2);
  });

  it("orders events by sequence, however they arrive", async () => {
    const { index } = setup([
      ...eventsOpening("https://github.com/acme/widgets/pull/2", "b", 5),
      ...eventsOpening(URL_42, "a", 1),
    ]);
    expect((await index.list("task-1")).map((ref) => ref.number)).toEqual([42, 2]);
  });
});
