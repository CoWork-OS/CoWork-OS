import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  StudioJob,
  StudioMachine,
  StudioRuntime,
  StudioSeat,
  StudioShot,
} from "../../../../shared/studio";
import type { StudioToolName } from "../../tools";
import { createCrew, SERVER } from "./crew-fixture";

let f: ReturnType<typeof createCrew>;
let light: StudioSeat;
let scenes: StudioSeat;
const call = (seat: StudioSeat, tool: StudioToolName, input: unknown = {}) =>
  f.crew.call({ seatId: seat.id, tool, input });
const shot = (change: Partial<StudioShot> = {}): StudioShot => ({
  id: "shot-3",
  filmId: "film",
  code: "s3",
  title: "The square",
  notes: "",
  frameStart: 1,
  frameEnd: 144,
  framesDir: "kareler/s3",
  status: "working",
  ownerSeatId: null,
  position: 0,
  updatedAt: 1,
  ...change,
});

beforeEach(async () => {
  f = createCrew();
  light = await f.seat("light");
  scenes = await f.seat("scenes");
  f.sql.putShots([shot()]);
});
afterEach(() => f.close());

describe("studio_send", () => {
  it("names the crew when a handle is wrong, and sends nothing", async () => {
    const answer = await call(light, "studio_send", { to: ["scenes", "sonnet"], body: "Hi" });
    expect(answer.ok).toBe(false);
    expect(answer.text).toContain("no agent named sonnet");
    expect(answer.text).toContain("@scenes");
    expect(await f.crew.messages("film")).toEqual([]);
  });

  it("marks a message to the director, also when agents get it too", async () => {
    await call(light, "studio_send", { to: "director, @scenes", body: "Which sky?", shot: "S3" });
    expect(await f.crew.messages("film")).toEqual([
      expect.objectContaining({
        forDirector: true,
        toSeatIds: [scenes.id],
        fromSeatId: light.id,
        shotId: "shot-3",
      }),
    ]);
  });

  it("refuses an empty message, one to itself, and input that is no object", async () => {
    for (const input of [{ to: ["light"], body: "me" }, { to: ["scenes"], body: " " }, "hello"]) {
      expect((await call(light, "studio_send", input)).ok).toBe(false);
    }
    expect(await f.crew.messages("film")).toEqual([]);
  });
});

it("studio_inbox reads once, and reminds once of what came with a turn", async () => {
  await call(scenes, "studio_send", { to: ["light"], body: "Waiting one" });
  expect((await call(light, "studio_inbox")).text).toContain("Waiting one");
  await call(scenes, "studio_send", { to: ["light"], body: "Came with the turn" });
  expect(await f.crew.takeWaiting(light.id)).toMatchObject({ hop: 1 });
  const again = (await call(light, "studio_inbox")).text;
  expect(again).toContain("No new messages");
  expect(again).toContain("already given");
  expect((await call(light, "studio_inbox")).text).toBe("No new messages.");
});

describe("reservations", () => {
  it.each(["studio_claim", "studio_release"] as const)(
    "keeps %s on the same shot if the director renames it during lookup",
    async (tool) => {
      if (tool === "studio_release") await call(light, "studio_claim", { target: "s3" });
      let rename: Promise<void> | undefined;
      f.deps.store.listShots = async (filmId) => {
        const shots = f.sql.listShots(filmId);
        rename ??= f.deps.films.exclusively(filmId, async () => {
          f.sql.putShots([shot({ code: "s03" })]);
        });
        // Let the rename start while the agent still has the old list.
        await new Promise<void>((resolve) => setImmediate(resolve));
        return shots;
      };
      const target = tool === "studio_claim" ? "shot:S3" : "s3";
      expect((await call(light, tool, { target })).ok).toBe(true);
      expect(rename).toBeDefined();
      await rename;
      expect(f.sql.listShots("film")[0].code).toBe("s03");
      expect((await f.crew.claims("film")).map((entry) => entry.target)).toEqual(
        tool === "studio_claim" ? ["shot:s03"] : [],
      );
    },
  );

  it("cover a folder and say who holds it", async () => {
    expect((await call(light, "studio_claim", { target: "path:./src/", note: "rig" })).ok).toBe(
      true,
    );
    const answer = await call(scenes, "studio_claim", { target: "path:/films/foundry/src/a.py" });
    expect(answer.ok).toBe(false);
    expect(answer.text).toMatch(/path:src: @light, 60 more min \(rig\)/);
    expect((await call(light, "studio_release", { target: "path:src" })).text).toContain(
      "Released",
    );
    expect((await call(scenes, "studio_claim", { target: "src/a.py" })).ok).toBe(true);
  });

  it("accept a shot in any case, and refuse unknown shots and paths outside", async () => {
    expect((await call(light, "studio_claim", { target: "S3" })).text).toContain("shot:s3");
    expect((await call(scenes, "studio_claim", { target: "shot:s3" })).ok).toBe(false);
    for (const target of ["shot:s9", "path:../other", "path:/etc/hosts", "path:.", "everything"]) {
      expect((await call(light, "studio_claim", { target })).ok).toBe(false);
    }
  });

  it("keep the Mac's graphics card for agents on the Mac, one at a time", async () => {
    const remote = await f.seat("remote", SERVER);
    expect((await call(remote, "studio_claim", { target: "mac-gpu" })).text).toContain("server");
    expect((await call(light, "studio_claim", { target: "mac-gpu", minutes: 9999 })).ok).toBe(true);
    expect((await call(scenes, "studio_claim", { target: "mac-gpu" })).text).toContain("@light");
  });
});

describe("studio_shot_update", () => {
  it("never approves, and leaves an approved shot as the director saw it", async () => {
    expect((await call(light, "studio_shot_update", { shot: "s3", status: "approved" })).ok).toBe(
      false,
    );
    expect(f.sql.listShots("film")[0].status).toBe("working");
    f.sql.putShots([shot({ status: "approved" })]);
    for (const input of [{ status: "todo" }, { last_frame: 90 }, { frames_dir: "kareler/new" }]) {
      expect((await call(light, "studio_shot_update", { shot: "s3", ...input })).ok).toBe(false);
    }
    expect((await call(light, "studio_shot_update", { shot: "s3", notes: "lens 35" })).ok).toBe(
      true,
    );
    expect(f.sql.listShots("film")[0]).toMatchObject({
      status: "approved",
      frameEnd: 144,
      notes: "lens 35",
    });
  });

  it("adds a shot only with its frames, inside the film", async () => {
    expect((await call(light, "studio_shot_update", { shot: "s4" })).text).toContain("first_frame");
    const frames = { shot: "s4", first_frame: 1, last_frame: "48" };
    expect((await call(light, "studio_shot_update", { ...frames, frames_dir: "../else" })).ok).toBe(
      false,
    );
    expect((await call(light, "studio_shot_update", { ...frames, mine: true })).ok).toBe(true);
    expect(f.sql.listShots("film")[1]).toMatchObject({
      code: "s4",
      frameEnd: 48,
      ownerSeatId: light.id,
      position: 1,
    });
  });

  it("keeps both of two changes made at the same time", async () => {
    await Promise.all([
      call(light, "studio_shot_update", { shot: "s3", notes: "fog" }),
      call(scenes, "studio_shot_update", { shot: "s3", title: "Square at noon" }),
    ]);
    expect(f.sql.listShots("film")[0]).toMatchObject({ notes: "fog", title: "Square at noon" });
  });
});

it("studio_submit adds a cut of this agent and tells the director", async () => {
  const input = {
    path: "/films/foundry/out/s3.mp4",
    label: "Second light test",
    shot: "s3",
    note: "Sky rough",
  };
  expect((await call(light, "studio_submit", input)).ok).toBe(true);
  expect(f.cuts[0]).toMatchObject({ path: "out/s3.mp4", shotId: "shot-3", fromSeatId: light.id });
  expect((await f.crew.messages("film")).at(-1)).toMatchObject({
    forDirector: true,
    body: "For review: Second light test\nSky rough",
  });
});

it("studio_submit respects what another agent reserved", async () => {
  const input = { path: "out/s3.mp4", label: "Light", shot: "s3" };
  const submit = () => call(light, "studio_submit", input);
  for (const target of ["shot:s3", "path:out/s3.mp4", "path:out"]) {
    await call(scenes, "studio_claim", { target });
    const answer = await submit();
    expect(answer.ok, target).toBe(false);
    expect(answer.text).toContain("@scenes");
    await call(scenes, "studio_release", { target });
  }
  expect(f.cuts).toEqual([]);
  expect(await f.crew.messages("film")).toEqual([]);
  // Its own reservation, and one of something else, do not stand in the way.
  await call(light, "studio_claim", { target: "shot:s3" });
  await call(scenes, "studio_claim", { target: "path:src" });
  expect((await submit()).ok).toBe(true);
  expect(f.cuts).toHaveLength(1);
});

describe("project jobs", () => {
  it("uses explicit uploads only and restricts a member to stopping its own command", async () => {
    f.deps.store.getFilm = async () => ({
      id: "film",
      workspaceId: "ws",
      name: "Inventory",
      kind: "general",
      folder: "",
      brief: "",
      paused: false,
      crewMachineIds: ["m1"],
      createdAt: 1,
      updatedAt: 2,
    });
    const job = { machine: "Lambda 1", name: "Count", command: "wc -l notes.md" };
    expect((await call(light, "studio_job_start", { ...job, send_code: true })).ok).toBe(false);
    expect((await call(light, "studio_job_start", job)).ok).toBe(true);
    expect(f.started).toMatchObject([
      { by: light.id, input: { upload: [], sendCode: false, bringBack: false, shotId: null } },
    ]);
    expect(f.started[0].input.frames).toBeUndefined();
    f.jobs.push({
      id: "aaa-test-job",
      machineId: "m1",
      filmId: "film",
      seatId: light.id,
      name: "Count",
      state: "running",
    } as StudioJob);
    expect((await call(scenes, "studio_job_stop", { job: "Count" })).ok).toBe(false);
    expect(f.stopped).toEqual([]);
    const stopped = await call(light, "studio_job_stop", { job: "Count" });
    expect(stopped.ok).toBe(true);
    expect(stopped.text).not.toContain("frames");
    expect(f.stopped).toEqual(["aaa-test-job"]);
  });
});

describe("render jobs", () => {
  const job = { machine: "lambda 1", name: "render s3", command: "blender -b", shot: "s3" };

  it("run only on machines the director opened, in the agent's name", async () => {
    expect((await call(light, "studio_job_start", job)).text).toContain("not opened");
    f.setFilm({ crewMachineIds: ["m1"] });
    const other = await call(light, "studio_job_start", { ...job, machine: "Private box" });
    expect(other.ok).toBe(false);
    expect(other.text).toContain("Lambda 1");
    expect(f.started).toEqual([]);

    expect((await call(light, "studio_job_start", { ...job, upload: ["src"] })).ok).toBe(true);
    expect(f.started).toEqual([
      {
        by: light.id,
        input: expect.objectContaining({
          machineId: "m1",
          shotId: "shot-3",
          upload: ["src"],
          sendCode: true,
          hours: 8,
          frames: { remoteDir: "kareler/s3", start: 1, end: 144 },
          bringBack: true,
        }),
      },
    ]);
  });

  it("take the film's code along, but not over what a server agent wrote in that folder", async () => {
    f.setFilm({ crewMachineIds: ["m1", "m2"] });
    f.sql.putAccount({
      id: "acc",
      machineId: "m1",
      program: "codex",
      label: "",
      configDir: "",
      status: {},
    });
    const inFilm = await f.seat("astra", SERVER);
    const elsewhere = await f.seat("noah", {
      ...SERVER,
      folder: "~/films/foundry",
    } as StudioRuntime);
    const sent = async (seat: StudioSeat, more: object = {}) => {
      const { text } = await call(seat, "studio_job_start", { ...job, ...more });
      return [f.started.at(-1)?.input.sendCode, text.includes("director's copy was not sent")];
    };
    expect(await sent(light)).toEqual([true, false]);
    expect(await sent(light, { send_code: false })).toEqual([false, false]);
    expect(await sent(inFilm)).toEqual([false, true]);
    expect(await sent(inFilm, { send_code: true })).toEqual([true, false]);
    expect(await sent(inFilm, { machine: "Private box" })).toEqual([true, false]);
    expect(await sent(elsewhere)).toEqual([true, false]);
    const { length } = f.started;
    expect((await call(light, "studio_job_start", { ...job, send_code: "maybe" })).ok).toBe(false);
    expect(f.started).toHaveLength(length);
  });

  it("keep to what the agent's session may do on its own", async () => {
    f.setFilm({ crewMachineIds: ["m1"] });
    const start = vi.spyOn(f.deps.machines, "startJob");
    const limits = {
      mayUse: vi.fn((file: string) => !file.includes("private")),
      reach: vi.fn(async () => undefined),
    };
    const run = (tool: StudioToolName, input: unknown) =>
      f.crew.call({ seatId: light.id, tool, input, limits });
    expect((await run("studio_job_start", { ...job, upload: ["src"] })).ok).toBe(true);
    expect(limits.reach).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }));
    const mayRead = start.mock.calls[0][2]!;
    expect(mayRead("/films/foundry/src/a.py")).toBe(true);
    expect(mayRead("/films/foundry/private/a.py")).toBe(false);

    const back = await run("studio_job_start", {
      ...job,
      frames_dir: "private/out",
      first_frame: 1,
      last_frame: 2,
    });
    expect(back.text).toContain("may not write to private/out");
    limits.reach.mockRejectedValue(new Error("Network access to Lambda 1 is not allowed"));
    expect((await run("studio_job_start", job)).text).toContain("Network access");
    expect(start).toHaveBeenCalledOnce();
  });

  it("do not start on a shot another agent reserved, or with files from outside", async () => {
    f.setFilm({ crewMachineIds: ["m1"] });
    expect((await call(light, "studio_job_start", { ...job, upload: ["../../.ssh"] })).ok).toBe(
      false,
    );
    await call(scenes, "studio_claim", { target: "shot:s3" });
    expect((await call(light, "studio_job_start", job)).text).toContain("@scenes");
    expect(f.started).toEqual([]);
  });

  it("are shown with their log, and the director's own cannot be stopped", async () => {
    f.setFilm({ crewMachineIds: ["m1"] });
    const base = {
      filmId: "film",
      machineId: "m1",
      machineName: "Lambda 1",
      state: "running",
      startedAt: 5,
      sync: { state: "copying", same: 3, total: 144, conflicts: [] },
      frames: { remoteDir: "kareler/s3", start: 1, end: 144 },
      framesDone: 7,
    };
    f.jobs.push(
      { ...base, id: "aaaaaaaa-1", name: "render s3", seatId: scenes.id } as unknown as StudioJob,
      { ...base, id: "bbbbbbbb-1", name: "sky", seatId: null } as unknown as StudioJob,
    );
    const shown = (await call(light, "studio_job_status", { job: "Render s3" })).text;
    expect(shown).toContain("7/144 frames");
    expect(shown).toContain("Fra:1");
    expect((await call(light, "studio_job_stop", { job: "sky" })).ok).toBe(false);
    expect((await call(light, "studio_job_stop", { job: "aaaaaa" })).ok).toBe(true);
    expect(f.stopped).toEqual(["aaaaaaaa-1"]);
  });
});

describe("studio_status", () => {
  it("tells a rented machine that starts, one that is not open and an open one apart", async () => {
    const at = new Date(2027, 0, 1, 19, 3).getTime();
    const rented = { name: "Lambda 1", machineId: "m1", endsAt: at, endedBy: "nobody" } as const;
    const status = async () => (await call(light, "studio_status")).text;
    const start = async () =>
      (await call(light, "studio_job_start", { machine: "Lambda 1", name: "a", command: "b" }))
        .text;

    f.rentals.push({ ...rented, state: "starting", startup: "booting" });
    expect(await status()).toContain("- Lambda 1: still starting, it boots.");
    expect(await start()).toContain("still starting");

    f.rentals[0] = { ...rented, state: "ready" };
    expect(await status()).toContain("- Lambda 1: ready, but the director has not opened it");
    expect(await start()).toContain("has not opened it");

    f.setFilm({ crewMachineIds: ["m1"] });
    f.deps.machines.machines = () => [
      { id: "m1", name: "Lambda 1", gpus: [], runningJobs: 0 } as unknown as StudioMachine,
    ];
    const open = await status();
    expect(open).not.toContain("not open");
    expect(open).toContain("planned end 2027-01-01 19:03, which the director has to carry out");
    f.rentals[0] = { ...rented, state: "ready", endedBy: "cost" };
    expect(await status()).toContain("ends 2027-01-01 19:03, when its cost limit is used up");
    f.rentals[0] = { ...rented, state: "ending" };
    expect(await status()).toContain("is being ended");
  });

  it("shows counted frames, the crew and what is reserved", async () => {
    await call(scenes, "studio_claim", { target: "shot:s3", note: "layout" });
    await call(scenes, "studio_send", { to: ["light"], body: "Look" });
    const { text } = await call(light, "studio_status");
    expect(text).toContain("You are @light");
    expect(text).toContain("1 message waits");
    expect(text).toMatch(
      /s3 "The square": 96\/144 frames \(1-144\), working, in kareler\/s3, missing 10-12/,
    );
    expect(text).toMatch(/shot:s3: @scenes, 60 more min \(layout\)/);
  });

  it("stays short for a large film with a long brief", async () => {
    f.setFilm({ brief: "x ".repeat(4_000) });
    f.sql.putShots(
      Array.from({ length: 300 }, (_, i) =>
        shot({ id: `id${i}`, code: `a${i}`, position: i + 1, title: "T".repeat(150) }),
      ),
    );
    const { text } = await call(light, "studio_status");
    expect(text.length).toBeLessThan(6_000);
    expect(text).toContain("more shots");
    expect(text).toContain("Machines open to the crew");
  });
});

it("a failure inside CoWork is told without a key", async () => {
  f.deps.films.progress = async () => {
    throw new Error("token=abcdefghijklmnop broke");
  };
  const answer = await call(light, "studio_status");
  expect(answer.ok).toBe(false);
  expect(answer.text).not.toContain("abcdefghijklmnop");
});

it("never writes over what the director changes in the same moment", async () => {
  let saved = () => {};
  const approval = f.deps.films.exclusively("film", async () => {
    const [current] = f.sql.listShots("film");
    await new Promise<void>((resolve) => (saved = resolve));
    f.sql.putShots([{ ...current, status: "approved" }]);
  });
  const update = call(light, "studio_shot_update", { shot: "s3", title: "Square at noon" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  saved();
  await approval;
  expect((await update).ok).toBe(true);
  expect(f.sql.listShots("film")[0]).toMatchObject({
    status: "approved",
    title: "Square at noon",
  });
});
