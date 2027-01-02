import * as fs from "fs";
import * as path from "path";
import { Readable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import type {
  StudioProject,
  StudioFilm,
  StudioJob,
  StudioJobInput,
} from "../../../../shared/studio";
import { jobEndNotice, jobEndNotices } from "../../crew/message-text";
import { remoteScript, type RemoteRunner } from "../../../gpu-machines/ssh";
import type { FilmPort, StoredJob, StoredRental, StudioStore } from "../../contracts";
import { MachineService } from "../machine-service";
import { MachineActivity } from "../machine-activity";
import { canRunJobs, LocalMachine, machine as plain } from "./local-machine";

vi.mock("electron", () => ({ app: { getPath: () => "/tmp" } }));

const MINUTE = 60_000;
const film = { id: "film-1234-5678", crewMachineIds: ["m1"] } as StudioFilm;
const WORK = "cowork/film-1234-56";
const machine: GpuMachine = { ...plain, hourlyUsd: 2 };

let box: LocalMachine;
let jobs: Map<string, StoredJob>;
let values: Map<string, string>;
let machines: GpuMachine[];
let rental: StoredRental | undefined;
let pastEnd = false;
let ahead: number;
let run: RemoteRunner;
let service: MachineService;
let activity: MachineActivity;
const ended = vi.fn();
const refreshed = vi.fn();
const services: MachineService[] = [];

function create(project: StudioProject = film, offlineArchive?: StudioProject): MachineService {
  const store: Partial<StudioStore> = {
    listJobs: async (filter) =>
      [...jobs.values()].filter(
        (job) =>
          (!filter.filmId || job.filmId === filter.filmId) &&
          (!filter.machineId || job.machineId === filter.machineId) &&
          (!filter.since || !job.endedAt || job.endedAt >= filter.since),
      ),
    getJob: async (id) => jobs.get(id) ?? null,
    putJob: async (job) => void jobs.set(job.id, structuredClone(job)),
    getValue: async (key) => values.get(key) ?? null,
    setValue: async (key, value) =>
      void (value === null ? values.delete(key) : values.set(key, value)),
    openTurns: async () => [],
    listFilms: async (archived) =>
      archived ? (offlineArchive ? [offlineArchive] : []) : [project],
    listSeats: async () => [],
    listTurns: async () => [],
    listShots: async () => [{ id: "shot-1", framesDir: "kareler/s1" }] as never,
    getSeat: async (id) => (id === "seat-1" ? ({ id, filmId: film.id } as never) : null),
  };
  const films: Partial<FilmPort> = {
    project: async () => project,
    projectPath: async (found) => {
      if (found.id === offlineArchive?.id) throw new Error("Archive disk offline");
      return box.here;
    },
    pathInProject: async (_film, relative) => path.join(box.here, relative),
    refreshProgress: refreshed,
    picture: async (file) => ({ dataUrl: `data:${fs.readFileSync(file, "utf8")}` }),
  };
  const created = new MachineService({
    activity,
    base: {
      store: store as StudioStore,
      publish: () => undefined,
      now: () => Date.now() + ahead,
      dataDir: path.join(box.root, "data"),
      workspace: async () => null,
    },
    films: films as FilmPort,
    run: (...args) => run(...args),
    scanHostKey: vi.fn(),
    settings: {
      list: () => machines,
      get: (id) => machines.find((entry) => entry.id === id),
      trustHostKey: vi.fn(),
    },
    rentalOfMachine: () => rental,
    isPastAgreedEnd: () => pastEnd,
    onJobEnded: ended,
    onMachinesChanged: () => undefined,
  });
  services.push(created);
  return created;
}

const input = (change: Partial<StudioJobInput> = {}): StudioJobInput => ({
  filmId: film.id,
  shotId: null,
  machineId: "m1",
  name: "render s1",
  command: "true",
  gpus: [],
  hours: 1,
  upload: [],
  sendCode: false,
  frames: { remoteDir: "out/s1", start: 1, end: 3 },
  bringBack: true,
  ...change,
});
const stored = (change: Partial<StoredJob> = {}): StoredJob => ({
  id: "job-1",
  filmId: film.id,
  shotId: null,
  seatId: null,
  machineId: "m1",
  remoteJobId: "film1234-render-s1-abcdef",
  name: "render s1",
  command: "true",
  gpus: [],
  upload: [],
  sendCode: false,
  frames: { remoteDir: "out/s1", start: 1, end: 3 },
  state: "running",
  startedAt: Date.now() - 10 * MINUTE,
  limitSeconds: 3600,
  sync: { state: "none", same: 0, total: 3, conflicts: [] },
  bringBack: true,
  ...change,
});
/** The record a job leaves on the machine. */
const remote = (files: Record<string, string>, id = "film1234-render-s1-abcdef") => {
  const now = Math.floor(Date.now() / 1000);
  const all = { started: String(now - 600), limit: "3600", "output.log": "Frame 1\n", ...files };
  for (const [name, content] of Object.entries(all)) {
    box.write(`home/.cowork/jobs/${id}/${name}`, content);
  }
};
/** The live process must also belong to the same boot, just like a real job. */
const runningRemote = (id?: string) =>
  remote(
    {
      pid: String(process.pid),
      boot:
        process.platform === "linux"
          ? fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8")
          : "",
    },
    id,
  );
const exit = (code: number, secondsAgo = 120) => ({
  exit: String(code),
  ended: String(Math.floor(Date.now() / 1000) - secondsAgo),
});
const frame = (number: number, age = 90, content = `frame ${number}`) =>
  box.write(`home/${WORK}/out/s1/000${number}.exr`, content, age);
const later = async (ms = 0) => {
  ahead += ms;
  (service as unknown as { tick(): void }).tick();
  await service.settled();
};
const job = async (id = "job-1") => (await service.jobs({})).find((entry) => entry.id === id)!;
const open = async (...list: StoredJob[]) => {
  for (const entry of list) jobs.set(entry.id, entry);
  service = create();
  await service.start();
  await service.settled();
};

beforeEach(() => {
  activity = new MachineActivity();
  box = new LocalMachine();
  jobs = new Map();
  values = new Map();
  machines = [machine];
  rental = undefined;
  ahead = 0;
  run = box.run;
  ended.mockReset();
  refreshed.mockReset();
});
afterEach(async () => {
  await Promise.all(services.splice(0).map((entry) => entry.close()));
  box.remove();
});

describe.runIf(canRunJobs)("a job from start to end", () => {
  it("keeps a non-film job explicit, recovers it after restart and counts log results before ending", async () => {
    const project: StudioProject = {
      id: film.id,
      workspaceId: "ws",
      kind: "research",
      name: "Library",
      folder: "",
      brief: "",
      paused: false,
      crewMachineIds: ["m1"],
      createdAt: 1,
      updatedAt: 1,
    };
    service = create(project);
    await service.start();
    box.write("here/list.md", "one\ntwo\n");
    box.write("here/omitted.py", "print('not sent')");
    const request = input({
      name: "Count",
      command: "wc -l < list.md > results.log",
      upload: ["list.md"],
      frames: undefined,
      bringBack: false,
    });
    for (const bad of [
      { shotId: "shot-1" },
      { sendCode: true },
      { bringBack: true },
      { frames: input().frames },
    ])
      await expect(service.startJob({ ...request, ...bad }, "seat-1")).rejects.toThrow(
        "without frames",
      );
    const started = await service.startJob(request, "seat-1");
    await service.close();
    service = create(project);
    await service.start();
    await vi.waitFor(
      async () => {
        await later(MINUTE);
        expect((await job(started.id)).state).toBe("finished");
      },
      { timeout: 15000, interval: 250 },
    );
    expect(box.exists(`home/${WORK}/omitted.py`)).toBe(false);
    expect(box.read(`home/${WORK}/results.log`).trim()).toBe("2");
    expect(refreshed).not.toHaveBeenCalled();
    expect((await service.leftOn("m1")).files).toMatchObject([
      { files: 1, example: "results.log" },
    ]);
    box.write(`home/${WORK}/_2026.csv`, "counts");
    box.write(`home/${WORK}/_01.final.md`, "results");
    box.write(`home/${WORK}/_001.exr`, "research image");
    expect((await service.leftOn("m1")).files).toMatchObject([{ files: 4, example: "_001.exr" }]);
  });
  it("keeps key files out of folders and explicit uploads from a crew member on a server", async () => {
    const privateFiles = [
      "src/credentials.json",
      "src/client_secret_12.json",
      "src/secrets/setup.py",
    ];
    for (const name of privateFiles) box.write(`here/${name}`, "fixture");
    box.write("here/src/key_light.py", "lighting");
    await open();
    await service.startJob(input({ sendCode: true, upload: ["src"] }), "seat-1");
    expect(box.read(`home/${WORK}/src/key_light.py`)).toBe("lighting");
    for (const name of privateFiles) {
      expect(box.exists(`home/${WORK}/${name}`)).toBe(false);
      await expect(service.startJob(input({ upload: [name] }), "seat-1")).rejects.toThrow(
        "may not read",
      );
      expect(box.exists(`home/${WORK}/${name}`)).toBe(false);
    }
  });

  it("sends no file that the agent's session may not read", async () => {
    box.write("here/src/a.py", "a");
    box.write("here/src/private/b.py", "b");
    await open();
    const mayRead = (file: string) => !file.includes("src/private");
    await service.startJob(input({ upload: ["src"] }), null, mayRead);
    expect(fs.existsSync(path.join(box.root, "home", WORK, "src/a.py"))).toBe(true);
    expect(fs.existsSync(path.join(box.root, "home", WORK, "src/private"))).toBe(false);
    await expect(
      service.startJob(input({ upload: ["src/private/b.py"] }), null, mayRead),
    ).rejects.toThrow("may not read src/private/b.py");
  });

  it("sends files, runs, counts frames, brings them back and verifies them", async () => {
    box.write(
      "here/src/draw one.sh",
      "for i in 1 2 3; do echo frame $i >kareler/s1/000$i.exr; done",
    );
    await open();
    const started = await service.startJob(
      input({
        command:
          'mkdir -p kareler/s1; bash "src/draw one.sh"; touch -t 202001010000 kareler/s1/*; echo done',
        frames: { remoteDir: "kareler/s1", start: 1, end: 3 },
        upload: ["src"],
        gpus: [1, 0],
        shotId: "shot-1",
      }),
      "seat-1",
    );
    expect(started).toMatchObject({ state: "running", seatId: "seat-1", machineName: "Box" });
    expect(started).not.toHaveProperty("bringBack");
    await vi.waitFor(
      async () => {
        await later(MINUTE);
        expect((await job(started.id)).sync.state).toBe("verified");
      },
      { timeout: 15_000, interval: 200 },
    );
    expect(await job(started.id)).toMatchObject({
      state: "finished",
      exitCode: 0,
      framesDone: 3,
      lastLine: "done",
      sync: { same: 3, total: 3 },
    });
    expect(box.read("here/kareler/s1/0002.exr")).toBe("frame 2\n");
    expect(ended).toHaveBeenCalledTimes(1);
    expect((await service.jobLog(started.id)).log).toContain("done");
    expect(await service.unfinishedOn("m1")).toEqual({ running: [], unsaved: [] });
    const command = fs
      .readdirSync(path.join(box.home, ".cowork/jobs"))
      .map((id) => box.read(`home/.cowork/jobs/${id}/command.sh`))[0];
    expect(command).toMatch(/^export CUDA_DEVICE_ORDER=PCI_BUS_ID\n/);
  }, 25_000);

  it("stops a running job", async () => {
    await open();
    const started = await service.startJob(input({ command: "sleep 60" }), null);
    // Over ssh this takes no time that anyone could be faster than.
    const folder = `home/.cowork/jobs/${started.remoteJobId}`;
    await vi.waitFor(() => expect(box.read(`${folder}/child`)).toMatch(/^\d+/));
    await service.stopJob(started.id, film.id);
    expect((await job(started.id)).state).toBe("stopped");
    await expect(service.stopJob(started.id, "other-film")).rejects.toThrow("not known");
  }, 25_000);
});

it.each([
  ["status: running\n", false],
  ["status: not started\n", false],
  ["status: done\n", true],
  ["status: error\n", true],
  // No cloud-init there.
  ["", true],
])("reads %j as a start that is over: %s", async (stdout, over) => {
  run = vi.fn(async () => ({ exitCode: 0, stdout, stderr: "", truncated: false }));
  service = create();
  expect(await service.hasBooted("m1")).toBe(over);
});

describe("starting", () => {
  it("refuses agents without the machine, and input that makes no sense", async () => {
    await open();
    machines = [machine, { ...machine, id: "m2", name: "Other" }];
    await expect(service.startJob(input({ machineId: "m2" }), "seat-1")).rejects.toThrow(
      "may not use",
    );
    await expect(service.startJob(input(), "stranger")).rejects.toThrow("agent of this film");
    await expect(service.startJob(input({ command: " " }), null)).rejects.toThrow("command");
    await expect(service.startJob(input({ hours: 100 }), null)).rejects.toThrow("hours");
    for (const remoteDir of ["../x", "/etc", "~/x"]) {
      const frames = { remoteDir, start: 1, end: 3 };
      await expect(service.startJob(input({ frames }), null)).rejects.toThrow("folder");
    }
    expect(jobs.size).toBe(0);
  });

  it("sends only files that differ, and says so when a chosen one can't be sent", async () => {
    box.write("here/a.py", "a");
    box.write("here/b.py", "b");
    box.write("here/.env", "secret");
    box.write(`home/${WORK}/a.py`, "a", 500);
    const before = fs.statSync(path.join(box.home, WORK, "a.py")).mtimeMs;
    await open();
    await service.startJob(input({ upload: ["a.py", "b.py"] }), null);
    expect(box.read(`home/${WORK}/b.py`)).toBe("b");
    expect(fs.statSync(path.join(box.home, WORK, "a.py")).mtimeMs).toBe(before);
    await expect(service.startJob(input({ upload: [".env"] }), null)).rejects.toThrow("keys");
    const failed = (await service.jobs({})).find((entry) => entry.state === "failed");
    expect(failed?.error).toContain("keys");
    // It never ran, so nothing of it can be lost.
    const { unsaved } = await service.unfinishedOn("m1");
    expect(unsaved.map((entry) => entry.id)).not.toContain(failed?.id);
  });

  it.runIf(process.platform === "darwin")(
    "checks the literal job path before sending a script into a differently spelled folder",
    async () => {
      const folder = "bölüm";
      const split = folder.normalize("NFD");
      box.write(`here/${folder}/scene.py`, "new");
      box.write(`home/${WORK}/${split}/scene.py`, "keep");
      await open();
      const upload = [`${folder}/scene.py`];
      await expect(
        service.startJob(input({ upload, command: `python3 ${folder}/scene.py` }), null),
      ).rejects.toThrow("spelling");
      expect(box.read(`home/${WORK}/${split}/scene.py`)).toBe("keep");
      const ok = await service.startJob(
        input({ upload, command: `python3 ${split}/scene.py` }),
        null,
      );
      expect(ok.state).not.toBe("failed");
      expect(box.read(`home/${WORK}/${split}/scene.py`)).toBe("new");
    },
  );

  it.runIf(process.platform === "darwin").each([
    ["goes into the folder", "bölüm", (dir: string) => `cd ${dir} && python3 scene.py`],
    ["uses the option terminator", "bölüm", (dir: string) => `cd -- ${dir} && python3 scene.py`],
    [
      "uses pushd after a command",
      "ilk bölüm",
      (dir: string) => `true && pushd '${dir}' && python3 scene.py`,
    ],
    [
      "uses an escaped folder",
      "ilk bölüm",
      (dir: string) => `cd ${dir.replace(" ", "\\ ")} && python3 scene.py`,
    ],
    ["goes into it in quotes", "bölüm 1", (dir: string) => `cd "./${dir}/"; python3 scene.py`],
    ["escapes a space", "bölüm 1", (dir: string) => `python3 ${dir.replace(" ", "\\ ")}/scene.py`],
  ] as const)("checks the spelling of a path when a command %s", async (_what, folder, command) => {
    const split = folder.normalize("NFD");
    box.write(`here/${folder}/scene.py`, "new");
    box.write(`home/${WORK}/${split}/scene.py`, "keep");
    await open();
    const start = (dir: string) =>
      service.startJob(input({ upload: [`${folder}/scene.py`], command: command(dir) }), null);
    await expect(start(folder)).rejects.toThrow("spelling");
    expect(box.read(`home/${WORK}/${split}/scene.py`)).toBe("keep");
    expect((await start(split)).state).not.toBe("failed");
    expect(box.read(`home/${WORK}/${split}/scene.py`)).toBe("new");
  });

  it.runIf(process.platform === "darwin")(
    "lets a command go into a new folder and use a folder's name as a word",
    async () => {
      const folder = "bölüm";
      box.write(`here/${folder}/scene.py`, "new");
      box.write(`home/${WORK}/${folder.normalize("NFD")}/scene.py`, "keep");
      await open();
      const command = `mkdir -p out/${folder} && cd out/${folder} && echo cd ${folder}`;
      const started = await service.startJob(
        input({ upload: [`${folder}/scene.py`], command }),
        null,
      );
      expect(started.state).not.toBe("failed");
    },
  );

  it("stops a render upload when the machine saves the same file during comparison", async () => {
    box.write("here/scene.blend", "local");
    box.write(`home/${WORK}/scene.blend`, "old");
    box.tool(
      "sha256sum",
      `cat >/dev/null
printf 'new work on the machine' >scene.blend
printf '%064d  -\\n' 0`,
    );
    await open();
    await expect(service.startJob(input({ upload: ["scene.blend"] }), null)).rejects.toThrow(
      "scene.blend could not be read on the machine or changed",
    );
    expect(box.read(`home/${WORK}/scene.blend`)).toBe("new work on the machine");
    expect((await service.jobs({}))[0].state).toBe("failed");
  });

  it("keeps what someone changed there since CoWork last sent it", async () => {
    box.write("here/a.py", "one");
    await open();
    await service.startJob(input({ upload: ["a.py"] }), null);
    const kept = () =>
      fs.readdirSync(path.join(box.home, WORK)).filter((name) => name.startsWith("a_machine-"));
    // What CoWork itself put there is replaced without a trace.
    box.write("here/a.py", "two");
    await service.startJob(input({ upload: ["a.py"] }), null);
    expect(kept()).toEqual([]);
    box.write(`home/${WORK}/a.py`, "an agent's work");
    box.write("here/a.py", "three");
    await service.startJob(input({ upload: ["a.py"] }), null);
    expect(box.read(`home/${WORK}/a.py`)).toBe("three");
    expect(kept()).toHaveLength(1);
    expect(box.read(`home/${WORK}/${kept()[0]}`)).toBe("an agent's work");
  });

  it("sends the film's code by itself, without the shots' frames, and only once", async () => {
    box.write("here/src/scene.py", "today");
    box.write("here/scene.blend", "large");
    box.write("here/kareler/s1/times.json", "{}");
    box.write(`home/${WORK}/src/scene.py`, "yesterday");
    await open();
    await expect(service.previewCode(film.id)).resolves.toEqual({ files: 1, bytes: 5 });
    const started = await service.startJob(input({ sendCode: true }), null);
    expect(started).toMatchObject({ upload: [], sendCode: true });
    expect(box.read(`home/${WORK}/src/scene.py`)).toBe("today");
    expect(box.exists(`home/${WORK}/scene.blend`)).toBe(false);
    expect(box.exists(`home/${WORK}/kareler`)).toBe(false);
    const { mtimeMs } = fs.statSync(path.join(box.home, WORK, "src/scene.py"));
    box.write("here/large.json", Buffer.alloc(2_000_001));
    await service.startJob(input({ sendCode: true, upload: ["scene.blend", "src"] }), null);
    expect(fs.statSync(path.join(box.home, WORK, "src/scene.py")).mtimeMs).toBe(mtimeMs);
    expect(box.read(`home/${WORK}/scene.blend`)).toBe("large");
    await expect(service.previewCode(film.id)).resolves.toEqual({
      files: 1,
      bytes: 5,
      leftOut: { files: 1, example: "large.json" },
    });
  });

  it("keeps a job whose start was not confirmed, and asks for it later", async () => {
    await open();
    run = async () => {
      throw new Error("The connection broke.");
    };
    const started = await service.startJob(input({ frames: undefined }), null);
    expect(started.state).toBe("starting");
    run = box.run;
    await later(10_000);
    expect(await job(started.id)).toMatchObject({
      state: "failed",
      error: "The job never began on Box.",
    });
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("following", () => {
  it("verifies each range in a shared folder even after telling the crew the job ended", async () => {
    const second = "film1234-render-s1-abcd12";
    remote(exit(0));
    remote(exit(0), second);
    frame(1, 120);
    frame(2, 40);
    frame(3, 1);
    const frames = { remoteDir: "out/s1", start: 1, end: 2 };
    await open(
      stored({ frames }),
      stored({ id: "job-2", remoteJobId: second, frames: { ...frames, start: 3, end: 3 } }),
    );
    await later(11 * MINUTE);
    expect(ended).toHaveBeenCalledTimes(2);
    expect((await job()).sync).toMatchObject({ state: "partial", same: 2, total: 2 });
    frame(2, 130);
    box.write(`home/${WORK}/out/s1/0002_depth.exr`, "depth", 1);
    await later(MINUTE);
    expect((await job()).sync.state).toBe("partial");
    box.write(`home/${WORK}/out/s1/0002_depth.exr`, "depth", 130);
    frame(3, 1);
    await later(MINUTE);
    expect((await job()).sync.state).toBe("verified");
    expect(box.read("here/out/s1/0002_depth.exr")).toBe("depth");
    expect((await job("job-2")).sync.state).toBe("partial");
    frame(3, 130);
    box.write(`home/${WORK}/out/s1/render.log`, "still writing");
    await later(MINUTE);
    expect((await job("job-2")).sync.state).toBe("verified");
    expect(await service.unfinishedOn("m1")).toEqual({ running: [], unsaved: [] });
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it("resumes a copy interrupted days ago and leaves conflicts for the person", async () => {
    const endedAt = Date.now() - 48 * 60 * MINUTE;
    for (const number of [1, 2, 3]) frame(number, 130);
    box.write("here/out/s1/0001.exr", "frame 1");
    box.write("here/out/s1/0002.exr", "mine");
    box.offline = true;
    await open(
      stored({
        startedAt: endedAt - 10 * MINUTE,
        endedAt,
        state: "finished",
        exitCode: 0,
        framesDone: 3,
        sync: { state: "copying", same: 1, total: 3, conflicts: [] },
      }),
    );
    expect((await job()).sync).toMatchObject({ state: "partial", same: 1 });
    box.offline = false;
    await later(6 * MINUTE);
    expect((await job()).sync).toMatchObject({
      state: "conflict",
      same: 2,
      conflicts: ["0002.exr"],
    });
    expect(box.read("here/out/s1/0002.exr")).toBe("mine");
    expect(box.read("here/out/s1/0003.exr")).toBe("frame 3");
    expect(ended).not.toHaveBeenCalled();
  });

  it.each(["remote", "local"])(
    "rechecks the %s sequence after all sidecars arrive",
    async (side) => {
      remote(exit(0));
      for (const n of [1, 2, 3]) frame(n, 130);
      box.write(`home/${WORK}/out/s1/0001_depth.exr`, "depth", 130);
      let edited = false;
      run = async (machine, command, options) => {
        const result = await box.run(machine, command, options);
        if (
          !edited &&
          command.includes("tar --format=pax") &&
          box.exists("here/out/s1/0001_depth.exr")
        ) {
          edited = true;
          if (side === "remote") frame(1, 130, "frame X");
          else box.write("here/out/s1/0001.exr", "frame X", 130);
        }
        return result;
      };
      await open(stored());
      await later(MINUTE);
      expect(edited).toBe(true);
      expect((await job()).sync.state).not.toBe("verified");
      expect((await job()).sync.same).toBe(2);
      await later(2 * MINUTE);
      expect((await job()).sync).toMatchObject({
        state: "conflict",
        same: 2,
        conflicts: ["0001.exr"],
      });
      expect(box.read("here/out/s1/0001.exr")).toBe(side === "local" ? "frame X" : "frame 1");
    },
  );

  it("detects an old project file after reconnect with no local job record", async () => {
    const { makeWorld } = await import("../../rentals/__tests__/fakes");
    const world = makeWorld(path.join(box.root, "world"));
    world.lambda.start({
      name: "Found",
      tags: [{ key: "cowork-rental", value: "cowork-1234abcd-567" }],
    });
    world.lambda.boot();
    const rents = world.window({
      leftOn: (id) => service.leftOn(id),
      unfinishedOn: (id) => service.unfinishedOn(id),
      activeOn: (id) => service.activeOn(id),
    });
    await rents.tick(true);
    rental = world.store.only();
    expect(rental).toMatchObject({ machineId: "m1", recovered: true, state: "ready" });
    box.write(`home/${WORK}/only-remote.txt`, "the only copy");
    await open();
    expect(box.read(`home/${WORK}/only-remote.txt`)).toBe("the only copy");
    const review = await rents.reviewEnd(rental.id);
    expect(review.unsaved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: expect.stringContaining("only-remote.txt") }),
        expect.objectContaining({ id: "files", name: expect.stringContaining("previous folder") }),
      ]),
    );
    await expect(rents.update({ rentalId: rental.id, endWhenDone: true })).rejects.toThrow(
      "recovered machine",
    );
  });

  it("keeps a recovered file in the review even when an archived project's disk is offline", async () => {
    rental = { id: "recovered", machineId: "m1", recovered: true, state: "ready" } as StoredRental;
    box.write(`home/${WORK}/only-remote.txt`, "only copy");
    service = create(film, { ...film, id: "archived-film", archivedAt: Date.now() });
    await service.start();
    await service.settled();
    const result = await service.leftOn("m1");
    expect(result.files).toMatchObject([{ example: "only-remote.txt" }]);
    expect(result.unchecked).toEqual([expect.stringContaining("archived-film")]);
  });

  it("reports a completed job once across a receipt cleanup failure", async () => {
    const remove = values.delete.bind(values);
    let interrupted = false;
    values.delete = (key) => {
      if (key === "machines.unannounced-jobs" && !interrupted && ended.mock.calls.length) {
        interrupted = true;
        throw new Error("storage interrupted after the channel write");
      }
      return remove(key);
    };
    const { createCrew } = await import("../../crew/__tests__/crew-fixture");
    const crew = createCrew();
    try {
      const recipient = await crew.seat("editor");
      ended.mockImplementation(async (job: StudioJob) => {
        await crew.crew.system(jobEndNotice({ ...job, filmId: "film" }));
      });
      remote(exit(1));
      await open(stored({ frames: undefined, seatId: recipient.id }));
      await service.close();
      expect(interrupted).toBe(true);
      service = create();
      await service.start();
      await service.settled();
      expect(ended.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(crew.systemLines()).toEqual([expect.stringContaining("did not finish")]);
      const [notice] = crew.sql.listMessages("film", null, 20);
      expect(notice.deliveries).toMatchObject([{ seatId: recipient.id }]);
      const corrected = jobEndNotice({ ...(await job()), filmId: "film", state: "finished" });
      await crew.crew.system(corrected);
      await crew.crew.system(corrected);
      expect(crew.systemLines()).toHaveLength(2);
      expect(crew.systemLines()).toContainEqual(expect.stringContaining("is over"));
    } finally {
      await crew.close();
    }
  });

  it("never verifies an empty EXR attempt by syncing earlier PNGs", async () => {
    remote(exit(1));
    for (const n of [1, 2, 3]) box.write(`home/${WORK}/out/s1/000${n}.png`, "preview", 4_000);
    for (const n of [1, 2]) frame(n, 160, "");
    await open(stored());
    await later(MINUTE);
    const result = await job();
    expect(result.state).toBe("failed");
    expect.soft(result.framesDone).toBe(0);
    expect(result.sync.state).not.toBe("verified");
  });

  it("does not verify a failed EXR job when a previous worker finishes the last PNG during it", async () => {
    remote(exit(1));
    for (const n of [1, 2, 3])
      box.write(`home/${WORK}/out/s1/000${n}.png`, "preview", n === 3 ? 150 : 4_000);
    for (const n of [1, 2]) frame(n, 160, "");
    await open(stored());
    await later(MINUTE);
    const result = await job();
    expect(result.state).toBe("failed");
    expect(result.framesDone).toBe(0);
    expect(result.sync.state).not.toBe("verified");
  });

  it("requires a new end confirmation if a different unsaved frame would be lost", async () => {
    const { makeWorld, rentInput } = await import("../../rentals/__tests__/fakes");
    const world = makeWorld(path.join(box.root, "world"));
    const rents = world.window({
      leftOn: (id) => service.leftOn(id),
      unfinishedOn: (id) => service.unfinishedOn(id),
      activeOn: (id) => service.activeOn(id),
    });
    await rents.rent(rentInput);
    world.lambda.boot();
    await rents.tick(true);
    rental = world.store.only();
    expect(rental.machineId).toBe("m1");
    remote(exit(1));
    frame(1, 150, "first");
    await open(stored({ bringBack: false }));
    await later(MINUTE);
    const review = await rents.reviewEnd(rental.id);
    expect(review.unsaved).toMatchObject([{ id: "job-1" }]);
    expect((await rents.reviewEnd(rental.id)).reviewId).toBe(review.reviewId);
    frame(1, 150, "other");
    const replaced = await rents.reviewEnd(rental.id);
    expect(replaced.reviewId).not.toBe(review.reviewId);
    await expect(rents.end(rental.id, { reviewId: review.reviewId })).rejects.toThrow(
      /changed|again/,
    );
    expect(world.lambda.count("/instance-operations/terminate")).toBe(0);
    frame(2, 1, "late output");
    expect(box.exists("here/out/s1/0002.exr")).toBe(false);
    const latest = await rents.reviewEnd(rental.id);
    const reply = await rents.end(rental.id, { reviewId: replaced.reviewId }).catch(String);
    expect.soft(latest.reviewId).not.toBe(replaced.reviewId);
    expect(world.lambda.count("/instance-operations/terminate")).toBe(0);
    expect(reply).toMatch(/changed|again/);
  });

  it("picks up a job after a restart that ended meanwhile, and tells of it once", async () => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    await open(stored());
    await later(MINUTE);
    expect(await job()).toMatchObject({ state: "finished", sync: { state: "verified", same: 3 } });
    expect(ended).toHaveBeenCalledTimes(1);
    expect(jobs.get("job-1")?.sync.state).toBe("verified");
    await service.close();
    service = create();
    await service.start();
    await later(MINUTE);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("says which results of a job stay on the machine", async () => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    box.write("here/src/a.py", "mine");
    box.write(`home/${WORK}/src/a.py`, "sent", 20 * 60);
    box.write(`home/${WORK}/render.log`, "log");
    box.write(`home/${WORK}/cache/dust_0001.vdb`, "volume");
    box.write(`home/${WORK}/tables/mass.csv`, "1");
    // A picture in a folder that no job brings back is lost as well.
    box.write(`home/${WORK}/looks/still_0001.png`, "p");
    // Jobs that end together share the folder: only one of them names the files.
    remote(exit(0), "film1234-next-abcdef");
    const next = { id: "job-2", remoteJobId: "film1234-next-abcdef", frames: undefined };
    await open(stored(), stored(next));
    await later(MINUTE);
    expect(ended).toHaveBeenCalledTimes(2);
    const named = ended.mock.calls.filter(([, results]) => results);
    expect(named).toHaveLength(1);
    const [told, left] = named[0];
    expect(left).toEqual({
      files: 3,
      bytes: 8,
      example: "cache/dust_0001.vdb",
      beside: [{ name: "render s1", seatId: null }],
    });
    expect(jobEndNotice(told, left).body).toContain(
      '3 new files, such as "cache/dust_0001.vdb", are only on Box:',
    );
  });

  it("calls no render slower whose cards finish together when it names none of them", async () => {
    runningRemote();
    // All 8 cards: a burst every 240 s, and 3 frames of the next one.
    for (let number = 1; number <= 67; number += 1) {
      const age = 10 + 240 * (8 - Math.floor((number - 1) / 8));
      box.write(`home/${WORK}/out/s1/${String(number).padStart(4, "0")}.exr`, "x", age);
    }
    const frames = { remoteDir: "out/s1", start: 1, end: 200 };
    await open(stored({ gpus: [], frames, startedAt: Date.now() - 60 * MINUTE }));
    await later(MINUTE);
    expect((await job()).framesDone).toBe(67);
    expect((await job()).slower).toBeUndefined();
  });

  it("leaves the files of a long job to its own agent while short ones end beside it", async () => {
    const check = { id: "check", seatId: "seat-check", name: "check", frames: undefined };
    const long = { id: "dust", seatId: "seat-dust", name: "dust", frames: undefined };
    const ids = { check: "film1234-check-abcdef", dust: "film1234-dust-abcdef" };
    remote(exit(0), ids.check);
    runningRemote(ids.dust);
    box.write(`home/${WORK}/dust/0001.vdb`, "dust", 200);
    // Written before the long job began, so it can only be the short one's.
    box.write(`home/${WORK}/check/early.csv`, "1", 9 * 60);
    await open(
      stored({ ...check, remoteJobId: ids.check }),
      stored({ ...long, remoteJobId: ids.dust, startedAt: Date.now() - 5 * MINUTE }),
    );
    await later(MINUTE);
    expect(ended.mock.calls.map(([of, left]) => [of.id, left])).toEqual([
      ["check", { files: 1, bytes: 1, example: "check/early.csv" }],
    ]);

    ended.mockClear();
    box.write(`home/${WORK}/dust/0002.vdb`, "dust", 1);
    remote(exit(0, 0), ids.dust);
    await later(MINUTE);
    expect(ended).toHaveBeenCalledTimes(1);
    const [of, left] = ended.mock.calls[0];
    expect(of.id).toBe("dust");
    expect(left).toMatchObject({ files: 2, beside: [{ name: "check", seatId: "seat-check" }] });
    const notice = jobEndNotice(of, left);
    expect(notice.toSeatIds).toEqual(["seat-dust"]);
    expect(jobEndNotices(of, left).map(({ toSeatIds }) => toSeatIds)).toEqual([
      ["seat-dust"],
      ["seat-check"],
    ]);
    expect(notice.body).toContain('Some can be from "check", which ran at the same time.');
  });

  it("names the files of a short job later when the long one beside it is lost", async () => {
    const ids = { check: "film1234-check-abcdef", dust: "film1234-dust-abcdef" };
    remote(exit(0), ids.check);
    runningRemote(ids.dust);
    box.write(`home/${WORK}/check/late.csv`, "1", 200);
    const check = { id: "check", seatId: "seat-check", name: "check", frames: undefined };
    await open(
      stored({ ...check, remoteJobId: ids.check }),
      stored({ id: "dust", name: "dust", frames: undefined, remoteJobId: ids.dust }),
    );
    await later(MINUTE);
    expect(ended.mock.calls.map((call) => call.length)).toEqual([1]);
    ended.mockClear();
    const { tracker } = service as unknown as {
      tracker: { patch: (id: string, change: Partial<StoredJob>) => Promise<unknown> };
    };
    await tracker.patch("dust", { state: "lost", endedAt: Date.now() + ahead });
    await later(MINUTE);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(ended.mock.calls[0][1]).toMatchObject({
      files: 1,
      example: "check/late.csv",
      beside: [{ name: "check", seatId: "seat-check" }],
    });
  });

  describe("files that wait for another job's notice", () => {
    const remoteId = (name: string) => `film1234-${name}-abcdef`;
    const task = (name: string, minutesAgo: number, change: Partial<StoredJob> = {}) =>
      stored({
        id: name,
        name,
        seatId: `seat-${name}`,
        frames: undefined,
        remoteJobId: remoteId(name),
        startedAt: Date.now() - minutesAgo * MINUTE,
        ...change,
      });
    const notices = () =>
      ended.mock.calls.map(([of, left]) => [of.id, left?.files ?? 0, left?.beside ?? []]);

    it("do not wait for a job that still sends its files", async () => {
      remote(exit(0), remoteId("dust"));
      box.write(`home/${WORK}/dust/last.vdb`, "dust", 240);
      await open(task("dust", 10));
      ended.mockClear();
      service = create();
      const { tracker } = service as unknown as {
        tracker: { add: (job: StoredJob) => Promise<void> };
      };
      jobs.set("dust", task("dust", 10));
      await tracker.add(task("render", 5, { state: "starting" }));
      await service.start();
      await later(MINUTE);
      expect(notices()).toEqual([["dust", 1, []]]);
    });

    it("are named when the job they waited for turns out never to have begun", async () => {
      remote(exit(0), remoteId("dust"));
      box.write(`home/${WORK}/dust/last.vdb`, "dust", 240);
      let silent = true;
      run = (on, script, options) =>
        silent && JSON.stringify([script, options]).includes(remoteId("render"))
          ? Promise.reject(new Error("no answer"))
          : box.run(on, script, options);
      await open(task("dust", 10), task("render", 5, { state: "starting" }));
      await later(MINUTE);
      expect(notices()).toEqual([["dust", 0, []]]);
      ended.mockClear();
      silent = false;
      // Only the app's clock goes on here, so no more than the age of the file.
      await later(2 * MINUTE);
      expect(notices()).toEqual([["render", 1, [{ name: "dust", seatId: "seat-dust" }]]]);
    });

    it("stay for the next notice when the machine could not list them", async () => {
      remote(exit(0), remoteId("dust"));
      box.write(`home/${WORK}/dust/last.vdb`, "dust", 240);
      let failing = true;
      run = (on, script, options) =>
        failing && script === remoteScript("date +%s")
          ? Promise.reject(new Error("too slow"))
          : box.run(on, script, options);
      await open(task("dust", 10));
      await later(MINUTE);
      expect(notices()).toEqual([["dust", 0, []]]);
      ended.mockClear();
      failing = false;
      remote(exit(0, 0), remoteId("check"));
      const { tracker } = service as unknown as {
        tracker: { add: (job: StoredJob) => Promise<void>; begun: (id: string) => void };
      };
      // It began after the file was written.
      await tracker.add(task("check", 0, { startedAt: Date.now() + ahead }));
      tracker.begun("check");
      await later(2 * MINUTE);
      expect(notices()).toEqual([["check", 1, [{ name: "dust", seatId: "seat-dust" }]]]);
    });
  });

  it("tells of an end again after a restart when that did not work", async () => {
    remote(exit(1));
    ended.mockRejectedValue(new Error("not now"));
    await open(stored({ frames: undefined }));
    await service.close();
    ended.mockResolvedValue(undefined);
    ended.mockClear();
    service = create();
    await service.start();
    await service.settled();
    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ id: "job-1", state: "failed" }));
  });

  it("does not take silence for an end", async () => {
    box.offline = true;
    await open(stored());
    for (let i = 0; i < 4; i++) await later(2 * MINUTE);
    expect(await job()).toMatchObject({ state: "unreachable", error: "Could not reach Box." });
    expect((await service.unfinishedOn("m1")).running).toHaveLength(1);
    expect(service.alerts().find(({ kind }) => kind === "machine_unreachable")?.detail).toContain(
      "Jobs may still run there. Could not reach Box.",
    );
    expect(ended).not.toHaveBeenCalled();
    box.offline = false;
    runningRemote();
    await later(5 * MINUTE);
    expect((await job()).state).toBe("running");
    expect((await job()).error).toBeUndefined();
  });

  it("sees that workers go on after the command, and verifies nothing before they rest", async () => {
    remote(exit(0, 590)); // the command only started workers
    frame(1, 90);
    frame(2, 7);
    await open(stored());
    await later(16_000);
    const seen = await job();
    expect(seen.state).toBe("finished");
    expect(seen.lastLine).toBe("The command is over, but new frames still appear: 2 of 3.");
    expect((await service.unfinishedOn("m1")).running).toHaveLength(1);
    await expect(service.stopJob("job-1")).rejects.toThrow("workers");
    expect(ended).not.toHaveBeenCalled();
    frame(3, 3); // all are there, but the last one may still be written
    await later(MINUTE);
    expect(await job()).toMatchObject({ framesDone: 3, sync: { state: "partial", same: 2 } });
    for (const number of [1, 2, 3]) frame(number, 70);
    await later(MINUTE);
    await later(MINUTE);
    expect((await job()).sync.state).toBe("verified");
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it("shows a running job that became much slower, until it recovers", async () => {
    runningRemote();
    const wide = { remoteDir: "out/s1", start: 1, end: 90 };
    const draw = (number: number, age: number) =>
      box.write(`home/${WORK}/out/s1/${String(number).padStart(4, "0")}.exr`, "frame", age);
    for (let i = 0; i < 12; i++) draw(i + 1, 400 + (11 - i) * 15);
    for (let i = 0; i < 5; i++) draw(13 + i, (4 - i) * 80);
    await open(stored({ frames: wide, gpus: [0] }));
    expect((await job()).slower?.now).toBeCloseTo(80, 0);
    expect((await job()).slower?.before).toBeCloseTo(15, 0);
    expect(service.alerts()).toContainEqual(
      expect.objectContaining({ kind: "job_slower", jobId: "job-1" }),
    );
    for (let i = 0; i < 17; i++) draw(i + 1, (16 - i) * 15);
    await later(MINUTE);
    expect((await job()).slower).toBeUndefined();
    expect(service.alerts().map(({ kind }) => kind)).not.toContain("job_slower");
  });

  it("knows a running job whose frames lie far apart", async () => {
    runningRemote();
    const draw = (number: number) =>
      box.write(`home/${WORK}/out/s1/${String(number).padStart(5, "0")}.exr`, "frame", 30);
    for (const number of [3515, 5000, 9000]) draw(number);
    await open(stored({ frames: { remoteDir: "out/s1", start: 3515, end: 14697 } }));
    expect(await job()).toMatchObject({ framesDone: 3, scattered: true });
    for (let number = 3516; number < 3530; number += 1) draw(number);
    await later(MINUTE);
    expect((await job()).scattered).toBeUndefined();
  });

  it("warns of a job that draws nothing new for much longer than usual", async () => {
    runningRemote();
    frame(1, 4_000);
    frame(2, 3_900);
    const frames = { remoteDir: "out/s1", start: 1, end: 9 };
    await open(stored({ frames, startedAt: Date.now() - 80 * MINUTE }));
    expect(await job()).toMatchObject({ stalled: true, framesDone: 2, newestFrame: 2 });
    expect(service.alerts().map((alert) => alert.kind)).toContain("job_stalled");
    frame(3, 1);
    await later(MINUTE);
    expect((await job()).stalled).toBe(false);
  });

  it("keeps different frames as a conflict until the person says replace", async () => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    box.write("here/out/s1/0002.exr", "older render", 500);
    await open(stored());
    await later(MINUTE);
    expect((await job()).sync).toMatchObject({
      state: "conflict",
      same: 2,
      conflicts: ["0002.exr"],
    });
    expect((await service.unfinishedOn("m1")).unsaved).toHaveLength(1);
    await service.syncJob("job-1", true);
    await service.settled();
    expect((await job()).sync).toMatchObject({ state: "verified", same: 3, conflicts: [] });
    expect(box.read("here/out/s1/0002.exr")).toBe("frame 2");
    const [old] = fs
      .readdirSync(path.join(box.here, "out"))
      .filter((name) => name.startsWith("s1_old-"));
    expect(box.read(`here/out/${old}/0002.exr`)).toBe("older render");
    expect(refreshed).toHaveBeenCalledWith(film.id);
  });

  it("says why frames did not come back and tries again", async () => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    run = (target, command, options) =>
      command.includes("tar --format=pax")
        ? Promise.reject(new Error("The connection broke."))
        : box.run(target, command, options);
    await open(stored());
    expect((await job()).sync).toMatchObject({ state: "failed", error: "The connection broke." });
    run = box.run;
    await later(6 * MINUTE);
    expect((await job()).sync.state).toBe("verified");
  });
});

describe("before a machine is ended", () => {
  it("does not start a short command or a retry in the middle of a final disk review", async () => {
    await open(
      stored({ state: "finished", endedAt: Date.now(), frames: undefined, bringBack: false }),
    );
    await activity.finalCheck("m1", async () => {
      await expect(
        service.startJob(input({ frames: undefined, bringBack: false }), null),
      ).rejects.toThrow("before shutdown");
      await expect(service.againJob("job-1")).rejects.toThrow("before shutdown");
      expect(jobs.size).toBe(1);
    });
  });

  const drawn = async (change: Partial<StoredJob> = {}) => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    await open(stored(change));
    await later(MINUTE);
  };

  it("brings other pictures of the frames back too", async () => {
    box.write(`home/${WORK}/out/s1/0002_depth.exr`, "depth 2", 130);
    await drawn();
    expect((await job()).sync).toMatchObject({ state: "verified", same: 3, total: 3 });
    expect(box.read("here/out/s1/0002_depth.exr")).toBe("depth 2");
    expect((await service.leftOn("m1")).files).toEqual([]);
  });

  describe("with an earlier render in another file type", () => {
    const six = { frames: { remoteDir: "out/s1", start: 1, end: 6 } };
    const png = (age: number) => {
      for (let n = 1; n <= 6; n += 1) {
        box.write(`home/${WORK}/out/s1/000${n}.png`, `png ${n}`, age - n);
      }
    };

    it("counts what this job drew and brings the earlier pictures home first", async () => {
      remote(exit(0));
      png(3_000);
      for (let n = 1; n <= 5; n += 1) frame(n, 130);
      // Its own depth picture is as new as its frames.
      box.write(`home/${WORK}/out/s1/0001_depth.exr`, "depth 1", 130);
      await open(stored(six));
      await later(MINUTE);
      const { framesDone, sync } = await job();
      // All six numbers are there as PNG, but this job drew only five.
      expect(framesDone).toBe(5);
      expect(sync).toMatchObject({ state: "partial", same: 5, total: 6 });
      expect((await service.unfinishedOn("m1")).unsaved).toHaveLength(1);
      const at = (name: string) => fs.statSync(path.join(box.here, "out/s1", name)).mtimeMs;
      expect(at("0006.png")).toBeLessThanOrEqual(at("0001.exr"));
    });

    it("keeps the earlier job whole when a later one draws another type", async () => {
      remote(exit(0, 400));
      png(500);
      for (let n = 1; n <= 5; n += 1) frame(n, 130);
      await open(stored(six));
      await later(MINUTE);
      expect(await job()).toMatchObject({
        framesDone: 6,
        sync: { state: "verified", same: 6, total: 6 },
      });
    });

    it("brings home what workers draw after an older render was found whole", async () => {
      // The command left them behind and was over before the first of them had loaded the scene.
      remote(exit(0, 90));
      png(5_000);
      await open(stored(six));
      await later(MINUTE);
      expect(await job()).toMatchObject({ framesDone: 6, sync: { state: "verified" } });
      for (const n of [1, 2]) frame(n, 40);
      await later(10 * MINUTE);
      expect(await job()).toMatchObject({ framesDone: 2, sync: { state: "partial", same: 2 } });
      expect(box.read("here/out/s1/0001.exr")).toBe("frame 1");
    });

    it("stops checking an older complete sequence 30 minutes after a successful exit", async () => {
      remote(exit(0, 90));
      png(5_000);
      const asked = vi.fn(box.run);
      run = asked;
      await open(stored(six));
      await later(MINUTE);
      const looks = () => asked.mock.calls.filter((call) => String(call[1]).includes("out/s1"));
      const before = looks().length;
      expect(before).toBeGreaterThan(0);
      await later(25 * MINUTE);
      const withinWindow = looks().length;
      expect(withinWindow).toBeGreaterThan(before);
      await later(6 * MINUTE);
      expect(looks()).toHaveLength(withinWindow);
      expect((await job()).sync.state).toBe("verified");
    });

    it("keeps a job that found all frames there apart from the claims of the next one", async () => {
      remote(exit(0, 400));
      const began = Math.floor(Date.now() / 1000) - 200;
      remote({ ...exit(1, 100), started: String(began) }, "film1234-render-s1-fedcba");
      png(5_000);
      for (const n of [1, 2]) frame(n, 150, "");
      const next = { id: "job-2", remoteJobId: "film1234-render-s1-fedcba" };
      await open(stored(six), stored({ ...six, ...next, startedAt: began * 1000 }));
      await later(MINUTE);
      expect(await job()).toMatchObject({ framesDone: 6, sync: { state: "verified", same: 6 } });
      const second = await job("job-2");
      expect(second).toMatchObject({ state: "failed", framesDone: 0 });
      expect(second.sync.state).not.toBe("verified");
    });

    it.each([
      ["workers draw on after another job began on other frames", 0, { start: 4, end: 6 }, {}],
      ["claims were cleared for a new run", 1, { start: 1, end: 3 }, { againOf: "job-1" }],
    ])("never counts the old pictures for a job whose %s", async (_what, code, range, link) => {
      const other = "film1234-render-s1-fedcba";
      const began = Math.floor(Date.now() / 1000) - 500;
      // The first command was over long before a frame was there.
      remote(exit(code, 598));
      remote({ ...exit(1, 100), started: String(began) }, other);
      png(5_000);
      frame(1, 130);
      const frames = { remoteDir: "out/s1", ...range };
      const next = stored({ id: "job-2", remoteJobId: other, frames, startedAt: began * 1000 });
      await open(stored(), { ...next, ...link });
      await later(MINUTE);
      const { framesDone, sync } = await job();
      expect(framesDone).toBe(1);
      expect(sync.state).toBe("partial");
    });
  });

  it("puts trial frames from another folder beside the shot's, not into them", async () => {
    await drawn({ shotId: "shot-1" });
    expect(box.exists("here/out/s1/0001.exr")).toBe(true);
    expect(box.exists("here/kareler")).toBe(false);
  });

  it("takes the word verified back when a frame is no longer here", async () => {
    await drawn();
    fs.rmSync(path.join(box.here, "out/s1/0002.exr"));
    await service.leftOn("m1");
    expect((await service.unfinishedOn("m1")).unsaved).toHaveLength(1);
    await service.settled();
    expect(box.read("here/out/s1/0002.exr")).toBe("frame 2");
  });

  it("names files that are only there or differ, not logs and older versions", async () => {
    box.write("here/src/a.py", "mine");
    box.write(`home/${WORK}/src/a.py`, "edit");
    box.write(`home/${WORK}/cache/Köprü duman.vdb`, "smoke");
    box.write(`home/${WORK}/render.log`, "log");
    box.write(`home/${WORK}/scene.blend1`, "old");
    await drawn();
    expect((await service.leftOn("m1")).files).toMatchObject([
      { files: 2, example: "cache/Köprü duman.vdb" },
    ]);
    box.offline = true;
    await expect(service.leftOn("m1")).rejects.toThrow();
  });

  it("closes its jobs once it is gone", async () => {
    runningRemote();
    await open(stored());
    expect((await job()).state).toBe("running");
    const at = Date.now() - MINUTE;
    await service.machineEnded("m1", at);
    expect(await job()).toMatchObject({
      state: "lost",
      endedAt: at,
      error: "The machine was ended.",
    });
    expect(ended).toHaveBeenCalledTimes(1);
    await service.machineEnded("m1", at);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});

describe("a returning rental", () => {
  const command = (change: Partial<StoredJob> = {}) =>
    stored({ frames: undefined, bringBack: false, limitSeconds: 72 * 3600, ...change });
  const active = (): StoredRental =>
    ({
      id: "r1",
      machineId: machine.id,
      instanceId: "i1",
      requestedAt: Date.now() - 20 * MINUTE,
      state: "ready",
    }) as StoredRental;
  const lost = () =>
    command({ state: "lost", endedAt: Date.now(), error: "The machine was ended." });

  it("does not substitute a saved machine rate or zero for an unpriced recovered rental", async () => {
    rental = { ...active(), recovered: true, hourlyUsd: 0 };
    await open();
    expect(service.machines()[0].hourlyUsd).toBeUndefined();
    rental = { ...rental, hourlyUsd: 0.46 };
    expect(service.machines()[0].hourlyUsd).toBe(0.46);
  });

  it("rejects new jobs and retries while termination is pending, even with SSH still available", async () => {
    rental = { ...active(), state: "ending" };
    await open(command({ state: "finished", endedAt: Date.now(), exitCode: 0 }));
    const remoteCall = vi.fn(box.run);
    run = remoteCall;
    await expect(service.startJob(input(), null)).rejects.toThrow("shutting down");
    await expect(service.startJob(input(), "seat-1")).rejects.toThrow("shutting down");
    await expect(service.againJob("job-1")).rejects.toThrow("shutting down");
    expect(remoteCall).not.toHaveBeenCalled();
    expect([...jobs.keys()]).toEqual(["job-1"]);
    expect(service.machines()[0].startBlocked).toContain("shutting down");
    rental = active();
    expect(service.machines()[0].startBlocked).toBeUndefined();
  });

  it("does not start a command if shutdown begins during file transfer", async () => {
    rental = active();
    await open();
    box.write("here/list.md", "one\ntwo\n");
    const start = "should-not-run";
    run = async (...args) => {
      const result = await box.run(...args);
      rental = { ...active(), state: "ending" };
      return result;
    };
    await expect(
      service.startJob(
        input({ upload: ["list.md"], command: "touch " + start, frames: undefined }),
        null,
      ),
    ).rejects.toThrow("shutting down");
    const [saved] = [...jobs.values()];
    expect(saved).toMatchObject({
      state: "failed",
      error: expect.stringContaining("shutting down"),
    });
    expect(saved.endedAt).toBeDefined();
    expect(box.exists(`home/${WORK}/${start}`)).toBe(false);
    expect((await service.unfinishedOn(machine.id)).running).toHaveLength(0);
  });

  it("keeps rental end tracking separate from ordinary SSH failure alerts", async () => {
    rental = active();
    box.offline = true;
    await open(command());
    await later(10 * MINUTE);
    expect(service.alerts().some((a) => a.kind === "machine_unreachable")).toBe(true);
    rental = { ...active(), state: "ending" };
    expect(service.alerts().some((a) => a.kind === "machine_unreachable")).toBe(false);
  });

  it("recovers a Linux job after reopening before the rental returns and blocks a stale retry", async () => {
    rental = active();
    runningRemote();
    await open(command());
    expect((await job()).state).toBe("running");
    rental = { ...rental, state: "ended" };
    await service.machineEnded(machine.id, Date.now());
    machines = [];
    expect((await job()).state).toBe("lost");
    await service.close();
    ahead += 26 * 60 * MINUTE;
    await open();
    expect((await service.unfinishedOn(machine.id)).running).toHaveLength(0);

    rental = active();
    machines = [machine];
    // Click before the background poll gets a chance to see the returning machine.
    expect(service.machines()[0]?.runningJobs).toBe(1);
    await expect(service.againJob("job-1")).rejects.toThrow("still runs");
    expect(jobs.size).toBe(1);
    expect((await service.unfinishedOn(machine.id)).running).toHaveLength(1);
    await later();
    expect((await job()).state).toBe("running");
    expect(jobs.get("job-1")?.endedAt).toBeUndefined();
    expect(jobs.get("job-1")?.error).toBeUndefined();
    remote(exit(0));
    await later(MINUTE);
    expect(await job()).toMatchObject({ state: "finished", exitCode: 0 });
    expect(ended.mock.calls.map(([entry]) => entry.state)).toEqual(["lost", "finished"]);
  });

  it("can stop the original Linux job as soon as its rental returns", async () => {
    rental = { ...active(), state: "ended" };
    machines = [];
    await open(lost());
    const stopped = vi.fn();
    run = async (target, command, options) => {
      if (!command.includes("kill -TERM")) return box.run(target, command, options);
      stopped(command);
      remote({ ...exit(143), stopped: "" });
      return { exitCode: 0, stdout: "", stderr: "", truncated: false };
    };
    rental = active();
    machines = [machine];
    await service.stopJob("job-1");
    expect(stopped).toHaveBeenCalledWith(expect.stringContaining(command().remoteJobId));
    expect((await job()).state).toBe("stopped");
  });

  it("backs off on a failed reconnect and stops polling a confirmed missing job", async () => {
    rental = active();
    const probes = vi.fn();
    run = async (target, command, options) => {
      if (command.includes("state=missing")) {
        probes();
        if (probes.mock.calls.length === 1) throw new Error("Offline");
      }
      return box.run(target, command, options);
    };
    await open(lost());
    expect((await job()).state).toBe("unreachable");
    await later(5_000);
    expect(probes).toHaveBeenCalledTimes(1);
    await later(MINUTE);
    expect((await job()).state).toBe("missing");
    await later(10 * MINUTE);
    expect(probes).toHaveBeenCalledTimes(2);
  });

  it("leaves a genuine command loss and jobs of a previous rental closed", async () => {
    rental = { ...active(), requestedAt: Date.now() };
    const first = lost();
    const other = command({
      id: "job-2",
      startedAt: Date.now(),
      state: "lost",
      endedAt: Date.now(),
      error: "The machine restarted, or something else ended the job.",
    });
    await open(first, other);
    await later(10 * MINUTE);
    expect(await service.unfinishedOn(machine.id)).toEqual({ running: [], unsaved: [] });
    expect((await job()).state).toBe("lost");
    expect((await job(other.id)).state).toBe("lost");
    expect(ended).not.toHaveBeenCalled();
  });
});

describe("again", () => {
  it("frees frames that were reserved and never drawn, and covers the earlier job", async () => {
    remote(exit(1));
    frame(1, 130);
    box.write(`home/${WORK}/out/s1/0002.exr`, "", 130);
    await open(stored({ bringBack: true }));
    expect(service.alerts().map((alert) => alert.kind)).toContain("job_failed");
    const next = await service.againJob("job-1", film.id);
    expect(next).toMatchObject({ command: "true", frames: { remoteDir: "out/s1" } });
    expect(box.exists(`home/${WORK}/out/s1/0001.exr`)).toBe(true);
    expect(box.exists(`home/${WORK}/out/s1/0002.exr`)).toBe(false);
    expect(service.alerts().filter((alert) => alert.jobId === "job-1")).toEqual([]);
    await expect(service.againJob(next.id)).rejects.toThrow("still runs");
  });

  it("starts a render only once at a time, whichever of its runs is asked", async () => {
    remote(exit(1));
    const second = "film1234-render-s1-second";
    remote(exit(1), second);
    await open(stored(), stored({ id: "job-2", remoteJobId: second, againOf: "job-1" }));
    const answers = await Promise.allSettled([
      service.againJob("job-1"),
      service.againJob("job-2", film.id),
    ]);
    expect(answers.map((answer) => answer.status)).toEqual(["fulfilled", "rejected"]);
    expect(jobs.size).toBe(3);
    await expect(service.againJob("job-2")).rejects.toThrow("Another run of this render");
    expect(jobs.size).toBe(3);
  });

  it("never puts a frame from here in place of one the machine finished", async () => {
    remote(exit(1));
    frame(1);
    box.write(`home/${WORK}/out/s1/0002.exr`, "", 130);
    for (const name of ["0001.exr", "0002.exr", "0009.exr", "draw.py"]) {
      box.write(`here/out/s1/${name}`, "from here");
    }
    box.write(`home/${WORK}/out/s1/0009.exr`, "not one of the job's");
    await open(stored({ upload: ["out"] }));
    await service.againJob("job-1");
    const there = (name: string) => box.read(`home/${WORK}/out/s1/${name}`);
    expect(there("0001.exr")).toBe("frame 1");
    expect(there("0002.exr")).toBe("from here");
    expect(there("0009.exr")).toBe("from here");
    expect(there("draw.py")).toBe("from here");
  });
});

describe.runIf(canRunJobs)("again, with files", () => {
  const over = async (id: string) => {
    // The shell runs on wall time. Wait for its atomic exit record before advancing
    // the tracker's clock, so a slow shell cannot miss the next minute-long poll.
    const exitFile = `home/.cowork/jobs/${jobs.get(id)!.remoteJobId}/exit`;
    await vi.waitFor(() => expect(box.exists(exitFile)).toBe(true), {
      timeout: 15_000,
      interval: 100,
    });
    await later(MINUTE);
    expect(await job(id)).toMatchObject({ state: "finished", exitCode: 0 });
  };

  it("sends what the first start sent, as it is now", async () => {
    box.write("here/scene.py", "one");
    box.write("here/model.blend", "one");
    await open();
    const first = await service.startJob(
      input({ sendCode: true, upload: ["model.blend"], frames: undefined }),
      null,
    );
    await over(first.id);
    box.write("here/scene.py", "two");
    box.write("here/model.blend", "two");
    const next = await service.againJob(first.id);
    expect(next).toMatchObject({ againOf: first.id, upload: ["model.blend"], sendCode: true });
    expect(box.read(`home/${WORK}/scene.py`)).toBe("two");
    expect(box.read(`home/${WORK}/model.blend`)).toBe("two");
  });

  it("still sends no file that the agent's session may not read", async () => {
    box.write("here/src/a.py", "a");
    box.write("here/src/private.py", "b");
    await open();
    const first = await service.startJob(
      input({ sendCode: true, upload: ["src"], frames: undefined }),
      "seat-1",
      (file) => !file.endsWith("private.py"),
    );
    expect(jobs.get(first.id)?.keptHere).toEqual(["src/private.py"]);
    expect(first).not.toHaveProperty("keptHere");
    await over(first.id);
    const next = await service.againJob(first.id);
    expect(box.exists(`home/${WORK}/src/a.py`)).toBe(true);
    expect(box.exists(`home/${WORK}/src/private.py`)).toBe(false);
    expect(jobs.get(next.id)?.keptHere).toEqual(["src/private.py"]);
  });
});

describe("the newest frame", () => {
  it("is shown from the machine without touching the film's folder", async () => {
    remote(exit(0));
    frame(1, 130);
    frame(3, 90);
    await open(stored({ bringBack: false }));
    expect(await service.jobFrame("job-1", 320)).toEqual({ dataUrl: "data:frame 3", frame: 3 });
    expect(box.exists("here/out")).toBe(false);
    box.offline = true;
    expect(await service.jobFrame("job-1", 320)).toEqual({ dataUrl: "data:frame 3", frame: 3 });
    expect((await service.unfinishedOn("m1")).unsaved).toHaveLength(1);
  });

  it("opens one connection however often a slow machine is asked", async () => {
    remote(exit(0));
    frame(1, 130);
    await open(stored({ bringBack: false }));
    let release = () => undefined as void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let connected = () => undefined as void;
    const connection = new Promise<void>((resolve) => (connected = resolve));
    run = async (...args) => {
      connected();
      await gate;
      return box.run(...args);
    };
    const before = box.calls;
    const same = [1, 2, 3].map(() => service.jobFrame("job-1", 320));
    // Which of two requests is first is only certain once one of them has its connection.
    await connection;
    const other = service.jobFrame("job-1", 640);
    expect(await other).toHaveProperty("problem");
    release();
    for (const one of await Promise.all(same)) expect(one).toMatchObject({ frame: 1 });
    expect(box.calls - before).toBe(2); // the sum, then the picture
  });
});

describe("alerts", () => {
  // Job polling and host readings are independent. Keep the CPU and GPU samples deterministic
  // even when the test machine is busy or has no /proc. Frame checks still use the real scripts.
  const idleReading = (ready: Promise<void> = Promise.resolve()) => {
    run = async (target, command, options) => {
      if (!command.includes("sample=end")) return box.run(target, command, options);
      await ready;
      const sample =
        "jobs=0\nload=0\ncards=read\ngpu=0, NVIDIA L40S, 46068, 512, 0, 40, 60\nsample=end\n";
      await options.onStdout?.(Readable.from([sample]));
      return { exitCode: 0, stdout: "", stderr: "", truncated: false };
    };
  };

  it("says when a paid machine can be ended, and stays quiet once dismissed", async () => {
    let report!: () => void;
    idleReading(new Promise<void>((resolve) => (report = resolve)));
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    try {
      await open(stored());
      await later(MINUTE);
      expect((await job()).sync.state).toBe("verified");
      expect(service.alerts().map((alert) => alert.kind)).not.toContain("safe_to_end");
    } finally {
      report();
    }
    await service.check("m1");
    expect(service.idleAt("m1")).toBeDefined();
    const [alert] = service.alerts();
    expect(alert).toMatchObject({ kind: "safe_to_end", machineId: "m1" });
    await service.dismissAlert(alert.id);
    expect(service.alerts()).toEqual([]);
    service = create();
    await service.start();
    await service.settled();
    expect(service.isDismissed(alert.id)).toBe(true);
  });

  it("does not call a machine safe to end while a card works or none can be read", async () => {
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    await open(stored());
    await later(MINUTE);
    // Let the reading that `later` started end first, or the check below could return it instead of
    // reading the new card.
    await service.check("m1");
    expect(service.alerts().map((alert) => alert.kind)).not.toContain("safe_to_end");
    box.tool("nvidia-smi", 'echo "0, NVIDIA L40S, 46068, 512, 100, 80, 300"');
    await service.check("m1");
    expect(service.alerts().map((alert) => alert.kind)).not.toContain("safe_to_end");
    expect(await service.activeOn("m1")).toMatchObject([{ id: "cards" }]);
  });

  it("takes no new work once the machine only waits for its last job", async () => {
    await open();
    pastEnd = true;
    expect(() => service.assertCanStart("m1")).toThrow(/past its planned end/);
    expect(service.machines()[0].startBlocked).toMatch(/move that end/);
    pastEnd = false;
    expect(() => service.assertCanStart("m1")).not.toThrow();
  });

  it("leaves ending to a rental that ends itself", async () => {
    idleReading();
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    rental = { id: "r1", name: "Box", hourlyUsd: 4.36, endWhenDone: true } as StoredRental;
    await open(stored());
    await later(MINUTE);
    await service.check("m1");
    expect(service.idleAt("m1")).toBeDefined();
    expect(service.alerts()).toEqual([]);
    expect(service.machines()[0]).toMatchObject({ hourlyUsd: 4.36, rentalId: "r1" });
  });

  it("does not call a machine safe to end while an older job's frames are not here", async () => {
    idleReading();
    remote(exit(0));
    for (const number of [1, 2, 3]) frame(number, 130);
    const older = stored({
      id: "job-0",
      state: "finished",
      exitCode: 0,
      frames: { remoteDir: "out/s0", start: 1, end: 5 },
      startedAt: Date.now() - 4 * 24 * 60 * MINUTE,
      endedAt: Date.now() - 3 * 24 * 60 * MINUTE,
    });
    await open(stored(), older);
    await later(MINUTE);
    await service.check("m1");
    expect(service.idleAt("m1")).toBeDefined();
    expect(service.alerts().map((alert) => alert.kind)).not.toContain("safe_to_end");
  });
});
