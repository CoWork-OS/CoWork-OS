import { EventEmitter } from "node:events";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Worker } from "node:worker_threads";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentUsage } from "../AgentUsage";

class FakeWorker extends EventEmitter {
  unref = vi.fn();
  terminate = vi.fn(async () => 0);
  postMessage = vi.fn();
}

const period = { startMs: 1, endMs: 2 };
const report = { agents: [], unreadFiles: 0, readAt: 3 };

describe("AgentUsage", () => {
  let home: string;
  let enabled: boolean;
  let workers: FakeWorker[];

  beforeEach(async () => {
    home = await fs.mkdtemp(path.join(os.tmpdir(), "agent-usage-host-"));
    enabled = true;
    workers = [];
  });
  afterEach(async () => {
    vi.useRealTimers();
    await fs.rm(home, { recursive: true, force: true });
  });

  const create = (env: NodeJS.ProcessEnv = {}) =>
    new AgentUsage({
      loadEnabled: () => enabled,
      saveEnabled: (next) => void (enabled = next),
      ownSessions: async () => [{ id: "own", since: 0 }],
      env,
      home,
      startWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker as unknown as Worker;
      },
    });
  const asked = (index = 0, times = 1) =>
    vi.waitFor(() => expect(workers[index]?.postMessage).toHaveBeenCalledTimes(times));

  it("reads nothing before the person turns it on, and stops when they turn it off", async () => {
    enabled = false;
    await fs.mkdir(path.join(home, ".claude/projects"), { recursive: true });
    const usage = create();
    expect(await usage.state()).toEqual({ agents: ["claude"], enabled: false });
    await expect(usage.read(period)).rejects.toThrow("turned off");
    expect(workers).toHaveLength(0);

    expect(await usage.enable(true)).toEqual({ agents: ["claude"], enabled: true });
    const reading = usage.read(period);
    await asked();
    await usage.enable(false);
    expect(workers[0].terminate).toHaveBeenCalled();
    workers[0].emit("exit", 1);
    await expect(reading).rejects.toThrow("stopped");
  });

  it("starts nothing when it is turned off while a report is being prepared", async () => {
    const usage = create();
    const reading = usage.read(period);
    await usage.enable(false);
    await expect(reading).rejects.toThrow("turned off");
    expect(workers).toHaveLength(0);
  });

  it("asks only for agents that keep records, in the folders they were told to use", async () => {
    const claude = path.join(home, "elsewhere");
    await fs.mkdir(path.join(claude, "projects"), { recursive: true });
    await fs.mkdir(path.join(home, ".codex"), { recursive: true });
    const reading = create({ CLAUDE_CONFIG_DIR: claude }).read({ ...period, folders: ["/work"] });
    await asked();
    expect(workers[0].postMessage).toHaveBeenCalledWith({
      ...period,
      folders: ["/work"],
      claudeDir: claude,
      ownSessions: [{ id: "own", since: 0 }],
    });
    workers[0].emit("message", { report });
    expect(await reading).toEqual(report);
  });

  it("answers one request at a time with the same worker", async () => {
    const usage = create();
    const first = usage.read(period);
    const second = usage.read(period);
    await asked();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(workers[0].postMessage).toHaveBeenCalledTimes(1);
    workers[0].emit("message", { error: "One folder is odd." });
    await expect(first).rejects.toThrow("One folder is odd.");
    await asked(0, 2);
    workers[0].emit("message", { report });
    expect(await second).toEqual(report);
    expect(workers).toHaveLength(1);
  });

  it("replaces a worker that broke", async () => {
    const usage = create();
    const broken = usage.read(period);
    await asked();
    workers[0].emit("error", new Error("out of memory"));
    await expect(broken).rejects.toThrow("could not be read");
    expect(workers[0].terminate).toHaveBeenCalled();

    const next = usage.read(period);
    await asked(1);
    workers[1].emit("message", { report });
    expect(await next).toEqual(report);
  });

  it("lets go of what it read after a while", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reading = create().read(period);
    await asked();
    workers[0].emit("message", { report });
    await reading;
    expect(workers[0].terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5 * 60_000);
    expect(workers[0].terminate).toHaveBeenCalled();
  });

  it("gives up on a worker that never answers", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const reading = create().read(period);
    const failure = expect(reading).rejects.toThrow("too long");
    await asked();
    vi.advanceTimersByTime(90_000);
    await failure;
    expect(workers[0].terminate).toHaveBeenCalled();
  });
});
