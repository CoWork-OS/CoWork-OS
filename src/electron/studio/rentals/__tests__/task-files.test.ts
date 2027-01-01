import * as fs from "fs/promises";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createJobId, workFolderFor } from "../../../gpu-machines/remote";
import { LocalMachine, machine } from "../../machines/__tests__/local-machine";
import { TaskFiles } from "../task-files";
import { FakeStore } from "./fakes";

const TASK = "4f2a99c1-0000-4000-8000-000000000000";
const work = `home/${workFolderFor(TASK)}`;
let box: LocalMachine;
let store: FakeStore;
let files: TaskFiles;

beforeEach(() => {
  box = new LocalMachine();
  store = new FakeStore();
  files = new TaskFiles(store.api, box.run);
});
afterEach(() => box.remove());

it("lists files that are only there, by folder, without logs and half files", async () => {
  box.write(`${work}/out/0001.png`, "one");
  box.write(`${work}/out/0002.png`, "two!");
  box.write(`${work}/scene.py`, "code");
  box.write(`${work}/render.log`, "log");
  box.write(`${work}/out/0003.png.tmp`, "half");
  expect(await files.left("r1", machine, TASK)).toEqual({
    running: [],
    files: [
      { name: "out", files: 2, bytes: 7, example: "out/0001.png" },
      { name: "scene.py", files: 1, bytes: 4, example: "scene.py" },
    ],
  });
});

it("counts a copied file as saved until it changes, also after a restart", async () => {
  box.write(`${work}/out/0001.png`, "one");
  box.write(`${work}/out/0002.png`, "two");
  const seen = await files.look(machine, TASK, ".");
  await files.remember("r1", seen, ["out/0001.png", "out/0002.png", "not-there"]);
  const restarted = new TaskFiles(store.api, box.run);
  expect((await restarted.left("r1", machine, TASK)).files).toEqual([]);
  // The record belongs to one rental.
  expect((await restarted.left("r2", machine, TASK)).files).toHaveLength(1);

  box.write(`${work}/out/0002.png`, "new");
  expect((await restarted.left("r1", machine, TASK)).files).toEqual([
    { name: "out", files: 1, bytes: 3, example: "out/0002.png" },
  ]);
  await restarted.forget("r1");
  expect((await restarted.left("r1", machine, TASK)).files[0].files).toBe(2);
});

it("finds nothing in a folder that was never made, and fails when the machine is unreachable", async () => {
  expect(await files.left("r1", machine, TASK)).toEqual({ running: [], files: [] });
  box.offline = true;
  await expect(files.left("r1", machine, TASK)).rejects.toThrow("Could not reach");
});

it("names the jobs of this session that still run, and no others", async () => {
  const running = createJobId(TASK, "render");
  const over = createJobId(TASK, "test frame");
  const ofAnother = createJobId("99999999-1111", "render");
  const boot = await fs.readFile("/proc/sys/kernel/random/boot_id", "utf8").catch(() => "");
  for (const id of [running, over, ofAnother]) {
    const job = `home/.cowork/jobs/${id}`;
    // This test's own process stands in for one that is alive.
    box.write(`${job}/pid`, String(process.pid));
    box.write(`${job}/boot`, boot);
    box.write(`${job}/started`, "1");
    box.write(`${job}/limit`, "60");
    box.write(`${job}/output.log`, "");
  }
  box.write(`home/.cowork/jobs/${over}/pid`, "");
  box.write(`home/.cowork/jobs/${over}/exit`, "0");
  box.write(`home/.cowork/jobs/${over}/ended`, "2");
  expect((await files.left("r1", machine, TASK)).running).toEqual([
    { id: running, name: "render" },
  ]);
  // Another session's job is reported apart: this one may not give it up.
  expect((await files.left("r1", machine, TASK)).others).toEqual(["The job render runs there"]);
});

it("finds a running job behind many newer ones, and a command somebody waits for", async () => {
  const boot = await fs.readFile("/proc/sys/kernel/random/boot_id", "utf8").catch(() => "");
  const long = createJobId(TASK, "render");
  box.write(`home/.cowork/jobs/${long}/pid`, String(process.pid));
  box.write(`home/.cowork/jobs/${long}/boot`, boot);
  await fs.utimes(`${box.home}/.cowork/jobs/${long}`, 1, 1);
  for (let index = 0; index < 25; index++) {
    const id = createJobId(TASK, `check ${index}`);
    box.write(`home/.cowork/jobs/${id}/pid`, "");
    box.write(`home/.cowork/jobs/${id}/exit`, "0");
  }
  const mine = createJobId(workFolderFor(TASK).split("/")[1], "command");
  box.write(`home/.cowork/jobs/${mine}.pid`, String(process.pid));
  box.write("home/.cowork/jobs/99999999-command-abcdef.pid", String(process.pid));
  const found = await files.left("r1", machine, TASK);
  expect(found.running).toEqual([
    { id: long, name: "render" },
    { id: mine, name: "a command" },
  ]);
  expect(found.others).toEqual(["Another command runs there"]);
});
