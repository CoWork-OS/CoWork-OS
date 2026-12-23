import { EventEmitter } from "events";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AtifTrajectory } from "../atif-trajectory";
import { buildDirectTaskArgs, parseArgs } from "../main";
import { assertTrajectoryWritable, TrajectoryFile } from "../trajectory-file";

let directory: string;
let filePath: string;

beforeEach(async () => {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-trajectory-"));
  filePath = path.join(directory, "logs", "trajectory.json");
});

afterEach(async () => {
  vi.useRealTimers();
  await fs.rm(directory, { recursive: true, force: true });
});

const read = async () => JSON.parse(await fs.readFile(filePath, "utf8")) as AtifTrajectory;

async function start(parents: Record<string, string | undefined> = {}) {
  await assertTrajectoryWritable(filePath);
  const events = new EventEmitter();
  const onError = vi.fn();
  const file = new TrajectoryFile({
    filePath,
    task: { id: "root", prompt: "Do it" },
    agent: { version: "1.0.0" },
    source: {
      on: (event, listener) => events.on(event, listener),
      getTaskById: async (id) => ({ parentTaskId: parents[id] }),
    },
    onError,
  });
  return { events, file, onError };
}

describe("TrajectoryFile", () => {
  it("writes while the task runs and once more at the end", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { events, file, onError } = await start();
    events.emit("assistant_message", { taskId: "root", message: "Working" });
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(async () => expect((await read()).steps).toHaveLength(2));

    events.emit("tool_call", { taskId: "root", tool: "read_file", toolUseId: "a", input: {} });
    await file.finish();
    events.emit("assistant_message", { taskId: "root", message: "Too late" });
    await file.finish();

    const { steps, session_id } = await read();
    expect(session_id).toBe("root");
    expect(steps).toHaveLength(2);
    expect(steps[1].tool_calls).toHaveLength(1);
    expect(await fs.readdir(path.dirname(filePath))).toEqual(["trajectory.json"]);
    expect(onError).not.toHaveBeenCalled();
  });

  it("nests sub-agents under the task that started them and leaves other tasks out", async () => {
    const { events, file } = await start({ child: "root", grandchild: "child", other: undefined });
    for (const taskId of ["child", "grandchild", "other"]) {
      events.emit("user_message", { taskId, message: `Prompt for ${taskId}` });
    }
    await file.finish();

    const trajectory = await read();
    expect(trajectory.subagent_trajectories?.map((t) => t.trajectory_id)).toEqual(["child"]);
    expect(
      trajectory.subagent_trajectories?.[0].subagent_trajectories?.map((t) => t.trajectory_id),
    ).toEqual(["grandchild"]);
  });

  it("refuses a path it can't write before the run starts", async () => {
    await expect(assertTrajectoryWritable(directory)).rejects.toThrow("it is a folder");
    await fs.writeFile(path.join(directory, "file"), "");
    await expect(
      assertTrajectoryWritable(path.join(directory, "file", "trajectory.json")),
    ).rejects.toThrow("Can't write the trajectory");
  });
});

describe("cowork run --trajectory", () => {
  it("passes an absolute path to the direct runner, and a missing one as empty", () => {
    const args = (argv: string[]) => buildDirectTaskArgs(parseArgs(argv), "hi").slice(-2);
    expect(args(["run", "hi", "--trajectory", "out/t.json"])).toEqual([
      "--trajectory",
      path.resolve("out/t.json"),
    ]);
    expect(args(["run", "hi", "--trajectory"])).toEqual(["--trajectory", ""]);
  });
});
