import { describe, expect, it } from "vitest";
import type { StudioAlert, StudioJob, StudioRental } from "../../../../shared/studio";
import {
  addedHourlyUsd,
  alertAction,
  alertsInOrder,
  ceilCents,
  cloudConsoleUrl,
  describeCards,
  describeHere,
  describeHourly,
  describeLoad,
  describePlannedEnd,
  describeRental,
  describeSent,
  describeSync,
  formatPrice,
  freeMachineName,
  jobsInOrder,
  loadPath,
  neverStarted,
  offerGroups,
  pathBelow,
  pathLines,
  plannedEndAt,
  positiveNumber,
  renderDraft,
  rentPlan,
  runsAgain,
  jobFramesText,
} from "../machine-model";
import { filmSnapshot, machinesSnapshot, offers } from "./fixtures";

const rental = machinesSnapshot().rentals[0];
const job = (id: string) => filmSnapshot().jobs.find((entry) => entry.id === id) as StudioJob;

describe("cards and load", () => {
  it("counts equal cards and names different ones", () => {
    const [lambda, workshop] = machinesSnapshot().machines;
    expect(describeCards(lambda.gpus)).toBe("4 × RTX A6000");
    expect(describeCards([...workshop.gpus, ...lambda.gpus])).toBe("RTX 4090 + 4 × RTX A6000");
    expect(describeCards([])).toBe("");
  });

  it("leaves a gap where a reading is missing and never draws it as 0", () => {
    expect(loadPath([10, 20, null, 30, null, 40, 50])).toBe("M53 90L54 80M56 70h0M58 60L59 50");
    expect(loadPath([null, null])).toBe("");
    expect(loadPath(Array.from({ length: 80 }, () => 100)).startsWith("M0 0L1 0")).toBe(true);
  });

  it("says the line in words", () => {
    expect(describeLoad([null])).toBe("No reading of the load yet");
    expect(describeLoad([10, 90, null])).toBe(
      "Mean load of the cards: unknown now, between 10% and 90% in the last 2 readings",
    );
  });
});

describe("money", () => {
  it("shows tenths of a cent and never rounds a total down", () => {
    expect(formatPrice(4.36)).toBe("$4.36");
    expect(formatPrice(1.385)).toBe("$1.385");
    expect(ceilCents(1.385 * 3)).toBe(4.16);
    expect(ceilCents(4.36 * 8)).toBe(34.88);
  });

  it("reads amounts, and refuses what could mean two things", () => {
    expect(positiveNumber(" $40 ", 100)).toBe(40);
    expect(positiveNumber("1,5", 100)).toBe(1.5);
    for (const text of ["", "0", "-3", "1,000", "1e3", "Infinity", "101", "4 h"]) {
      expect(positiveNumber(text, 100), text).toBeNull();
    }
  });

  it("lets the most it may cost follow hours and price until it is typed", () => {
    expect(rentPlan(4.36, "8", null)).toMatchObject({ hours: 8, capUsd: 34.88 });
    expect(rentPlan(5, "8", null).capUsd).toBe(40);
    expect(rentPlan(5, "8", "20")).toMatchObject({ capUsd: 20, usedUpAfterHours: 4 });
    expect(rentPlan(5, "x", null)).toMatchObject({ hours: null, capUsd: null });
    expect(rentPlan(5, "900", null).hours).toBeNull();
    // An empty field is no amount; it follows the hours only once the person has left it.
    expect(rentPlan(5, "8", "").capUsd).toBeNull();
  });

  it("ends at the limit before the hours are over, except where nobody holds to it", () => {
    const plan = { requestedAt: 0, endsAt: 24 * 3_600_000, capUsd: 34.88, hourlyUsd: 4.36 };
    expect(plannedEndAt({ ...plan, cloud: "runpod" })).toBeCloseTo(8 * 3_600_000, 0);
    expect(plannedEndAt({ ...plan, cloud: "shadeform", capUsd: 200 })).toBe(plan.endsAt);
    expect(plannedEndAt({ ...plan, cloud: "lambda" })).toBe(plan.endsAt);
  });

  it("counts the price of added machines apart from rented ones", () => {
    const { machines } = machinesSnapshot();
    expect(addedHourlyUsd(machines)).toBe(1.1);
    expect(describeHourly({ machines, runningHourlyUsd: 4.36 })).toBe(
      "$4.36/h rented · own machines $1.10/h",
    );
    expect(describeHourly({ machines, runningHourlyUsd: 0 })).toBe("Own machines $1.10/h");
    expect(describeHourly({ machines: [], runningHourlyUsd: 0 })).toBe("");
  });

  it("says that Lambda does not stop by itself", () => {
    expect(describePlannedEnd("lambda", 4.36)).toMatch(/does not end it by itself.*\$4\.36/);
    expect(describePlannedEnd("runpod", 1)).toMatch(/disk goes on costing/);
    expect(cloudConsoleUrl("lambda")).toMatch(/^https:\/\/[^/]+$/);
  });

  it("proposes a free name", () => {
    expect(freeMachineName("lambda", ["lambda 1", "Lambda 3"])).toBe("Lambda 2");
  });
});

describe("offers", () => {
  it("groups by card, puts what is sold out last and filters", () => {
    const names = (...filters: Parameters<typeof offerGroups>[1][]) =>
      offerGroups(offers(), filters[0] ?? new Set()).map((group) => group.gpuModel);
    expect(names()).toEqual(["RTX 4090", "RTX A6000", "H100"]);
    expect(names(new Set(["rendering"] as const))).toEqual(["RTX A6000"]);
    expect(names(new Set(["simulation"] as const))).toEqual(["RTX A6000", "H100"]);
    expect(names(new Set(["rendering", "cheap"] as const))).toEqual(["RTX A6000"]);
  });
});

describe("renders", () => {
  it("says where the frames are", () => {
    const s2 = job("job-s2");
    expect(describeSync(s2)?.text).toMatch(/^All 108 frames are here and identical$/);
    expect(describeSync({ ...s2, frames: undefined })).toBeNull();
    const conflict = { ...s2.sync, state: "conflict" as const, conflicts: ["0101.exr"] };
    expect(describeSync({ ...s2, sync: conflict })?.text).toBe(
      "1 frame here differs from the machine's",
    );
  });

  it("claims no frames where there are none or nobody looked", () => {
    const { at: _at, ...sync } = job("job-s2").sync;
    const none = { ...job("job-s4"), sync: { ...sync, state: "none" as const, same: 0 } };
    const text = (change: Partial<StudioJob>, gone = false) =>
      describeSync({ ...none, ...change }, gone)?.text;
    expect(text({ state: "starting", framesDone: undefined })).toBe("No finished frame yet");
    expect(text({ framesDone: undefined })).toMatch(/not counted yet/);
    expect(text({ framesDone: 0 })).toBe("No finished frame yet");
    expect(text({ framesDone: 0, state: "finished" })).toBe("It drew no frames");
    expect(text({ framesDone: 48 })).toBe(
      "48 finished frames on the machine, not compared with this computer yet",
    );
    expect(text({ framesDone: 48 }, true)).toMatch(/machine is gone, and no frame was brought/);
    const partial = { ...none.sync, state: "partial" as const, same: 40, total: 144, at: 1 };
    expect(text({ sync: partial }, true)).toBe("The machine is gone; 40 of 144 frames are here");
    expect(describeSync(job("job-s2"), true)?.text).toMatch(/are here and identical/);
    expect(describeHere(none)).toBe("– here");
    expect(describeHere({ sync: { ...none.sync, at: 1 } })).toBe("0 here");
  });

  it("tells a render that never started from one that failed", () => {
    const failed = { ...job("job-s4"), state: "failed" as const, framesDone: undefined };
    expect(neverStarted(failed)).toBe(true);
    expect(neverStarted({ ...failed, exitCode: 1 })).toBe(false);
    expect(neverStarted({ ...failed, state: "stopped", framesDone: 12 })).toBe(false);
    expect(describeSync(failed)?.text).toMatch(/never started/);
  });

  it("knows when another run of the same render is at work", () => {
    const run = (id: string, state: StudioJob["state"], againOf?: string): StudioJob => ({
      ...job("job-s4"),
      id,
      state,
      againOf,
    });
    const first = run("1", "failed");
    const second = run("2", "failed", "1");
    const third = run("3", "running", "1");
    expect(runsAgain(first, [first, second, third])).toBe(true);
    // Its brother from the same first run draws the same frames.
    expect(runsAgain(second, [first, second, third])).toBe(true);
    expect(runsAgain(third, [first, second, third])).toBe(false);
    expect(runsAgain(first, [first, second, { ...third, state: "finished" }])).toBe(false);
    // The same command alone says nothing: somebody may have started it anew on purpose.
    expect(runsAgain(first, [first, run("4", "running")])).toBe(false);
    // The first run is no longer in the list.
    expect(runsAgain(second, [second, third])).toBe(true);
  });

  it("names what was sent with a render", () => {
    expect(describeSent({ sendCode: true, upload: ["town.blend"] })).toBe(
      "The film's code, town.blend",
    );
    expect(describeSent({ sendCode: false, upload: ["a", "b", "c", "d", "e", "f"] })).toBe(
      "a, b, c, d, 2 more",
    );
    expect(describeSent({ sendCode: false, upload: [] })).toBe("");
  });

  it("puts open ones first", () => {
    const order = jobsInOrder(filmSnapshot().jobs).map((entry) => entry.state);
    const lastOpen = Math.max(order.lastIndexOf("running"), order.lastIndexOf("starting"));
    expect(order.slice(0, lastOpen + 1)).not.toContain("done");
  });

  it("starts from the last render of the shot, with the frames of the shot", () => {
    const { shots, jobs } = filmSnapshot();
    const shot = shots.find((entry) => entry.id === "shot-4");
    const { draft, from, upload, sendCode, otherShot } = renderDraft(shot, jobs);
    expect(from?.id).toBe("job-s4");
    expect(draft.command).toBe(from?.command);
    expect(draft.start).toBe(String(shot?.frameStart));
    expect({ upload, sendCode, otherShot }).toEqual({
      upload: ["assets/town.blend"],
      sendCode: true,
      otherShot: false,
    });
    expect(renderDraft(shot, [])).toMatchObject({
      from: null,
      upload: [],
      sendCode: true,
      draft: { command: "", name: `${shot?.code} render` },
    });
    const part = { ...job("job-s4"), frames: { remoteDir: "x", start: 320, end: 330 } };
    expect(renderDraft(shot, jobs, part)).toMatchObject({
      from: part,
      draft: { remoteDir: "x", start: "320", end: "330" },
    });
  });

  it("takes the command of the film's last render for a shot without one, but not its folder", () => {
    const shot = filmSnapshot().shots.find((entry) => entry.id === "shot-4");
    const last = { ...job("job-s3"), startedAt: 9, upload: ["town.blend"] };
    expect(renderDraft(shot, [{ ...job("job-s2"), startedAt: 5 }, last])).toMatchObject({
      from: last,
      otherShot: true,
      upload: ["town.blend"],
      draft: {
        command: last.command,
        name: `${shot?.code} render`,
        remoteDir: shot?.framesDir,
        start: String(shot?.frameStart),
      },
    });
    // Without a shot the same command draws the same frames into the same folder.
    expect(renderDraft(undefined, [last])).toMatchObject({
      otherShot: false,
      draft: { name: last.name, remoteDir: "kareler2/s3", start: "204", end: "311" },
    });
  });

  it("leaves the code out only when the person did so last time", () => {
    const person = { ...job("job-s4"), seatId: null, sendCode: false };
    const agent = { ...person, seatId: "seat-codex" };
    expect(renderDraft(undefined, [person]).sendCode).toBe(false);
    expect(renderDraft(undefined, [agent]).sendCode).toBe(true);
    expect(renderDraft(undefined, [agent], agent).sendCode).toBe(false);
  });

  it("cleans paths and keeps them inside the film", () => {
    expect(pathLines(" ./src/ \n\nsrc\nassets\\a.blend")).toEqual(["src", "assets/a.blend"]);
    expect(pathBelow("/films/foundry", "/films/foundry/src/a.py")).toBe("src/a.py");
    expect(pathBelow("/films/foundry", "/films/foundry2/a.py")).toBeNull();
  });
});

describe("alerts and rentals", () => {
  it("does not describe an unpriced recovery as a free machine", () => {
    const found = { ...rental, recovered: true, hourlyUsd: 0 };
    expect(describeRental(found).detail).toContain("has not reported its hourly price");
    expect(describeHourly(machinesSnapshot({ rentals: [found] }))).toContain("Rental rate unknown");
    expect(
      describeHourly(machinesSnapshot({ rentals: [{ ...found, state: "ended" }] })),
    ).not.toContain("unknown");
  });

  const alert = (change: Partial<StudioAlert>): StudioAlert => ({
    id: "a",
    level: "warning",
    kind: "safe_to_end",
    title: "",
    detail: "",
    rentalId: rental.id,
    at: 1,
    ...change,
  });

  it("puts the most urgent first", () => {
    const list = [alert({ id: "i", level: "info", at: 9 }), alert({ id: "u", level: "urgent" })];
    expect(alertsInOrder(list).map((entry) => entry.id)).toEqual(["u", "i"]);
  });

  it("offers the one thing to do", () => {
    const act = (change: Partial<StudioAlert>, state: Partial<StudioRental> = {}) =>
      alertAction(alert(change), [{ ...rental, ...state }])?.kind;
    expect(act({}, { endWhenDone: true })).toBe("keep");
    expect(act({}, { endWhenDone: false })).toBe("end");
    expect(act({ kind: "rental_unknown" }, { state: "unknown" })).toBe("end");
    expect(act({ kind: "rental_ending" })).toBe("plan");
    expect(act({ kind: "rental_ending" }, { state: "stopped" })).toBe("end");
    expect(act({ kind: "rental_failed" }, { state: "ending" })).toBeUndefined();
    expect(act({ kind: "job_stalled", jobId: "j" })).toBe("render");
    expect(act({ kind: "machine_unreachable", machineId: "m", rentalId: undefined })).toBe(
      "address",
    );
    // Its provider tells CoWork the address of a rented one.
    expect(act({ kind: "machine_unreachable", machineId: "m", rentalId: "gone" })).toBe("check");
  });

  it("says plainly when the provider gave no clear answer", () => {
    expect(describeRental({ ...rental, state: "unknown" }).detail).toMatch(
      /Lambda gave no clear answer\. .*may be costing you \$4\.36 an hour/,
    );
    expect(describeRental({ ...rental, state: "ending" }).detail).toMatch(/may still cost money/);
  });
});

describe("the frames of a job", () => {
  const frames = { remoteDir: "frames/s1", start: 125, end: 250 };

  it("is no fraction when a job ended well with the frames it picked", () => {
    expect(jobFramesText({ frames, framesDone: 3, state: "finished" })).toBe("3 in 125–250");
    expect(jobFramesText({ frames, framesDone: 126, state: "finished" })).toBe("126 / 126");
    expect(jobFramesText({ frames, framesDone: 3, state: "running" })).toBe("3 / 126");
    expect(jobFramesText({ frames, framesDone: 3, state: "failed" })).toBe("3 / 126");
    expect(jobFramesText({ state: "finished" })).toBe("");
  });

  it("is no fraction either while a job draws frames far apart", () => {
    const wide = { remoteDir: "frames/full1", start: 3515, end: 14697 };
    const picks = { frames: wide, framesDone: 7, scattered: true };
    expect(jobFramesText({ ...picks, state: "running" })).toBe("7 in 3515–14697");
    const sync = { state: "partial" as const, same: 5, total: 11_183, conflicts: [], at: 1 };
    const text = (change: Partial<StudioJob>) =>
      describeSync({ ...picks, state: "running", sync, ...change })?.text;
    expect(text({})).toBe("5 of 7 finished frames are here and identical");
    expect(text({ sync: { ...sync, state: "copying" } })).toBe(
      "Bringing frames back, 5 of 7 finished ones are here",
    );
    const all = { ...sync, same: 7 };
    expect(text({ sync: all })).toBe("All 7 finished frames are here and identical");
    // Its end says as much as the distance between the frames.
    expect(text({ sync: all, state: "finished", scattered: undefined })).toBe(
      "All 7 finished frames are here and identical",
    );
    expect(text({ sync: all, scattered: undefined })).toBe(
      "7 of 11,183 frames are here and identical",
    );
  });
});
