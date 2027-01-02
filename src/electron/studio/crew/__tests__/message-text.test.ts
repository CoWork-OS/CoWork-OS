import { describe, expect, it } from "vitest";
import type { StudioJob } from "../../../../shared/studio";
import { jobEndNotice } from "../message-text";
import { jobFramesText, jobText } from "../status-text";

const job = (change: Partial<StudioJob>) =>
  ({
    id: "j",
    filmId: "film",
    shotId: null,
    seatId: null,
    machineName: "Lambda 1",
    name: "s3 picks",
    state: "finished",
    frames: { remoteDir: "s3", start: 125, end: 250 },
    framesDone: 3,
    ...change,
  }) as StudioJob;

describe("the frames of a job that is over", () => {
  it("does not make a finished job for three picked frames look unfinished", () => {
    expect(jobEndNotice(job({})).body).toBe(
      'The render "s3 picks" on Lambda 1 is over. 3 of the frames 125 to 250 are there. That is complete if the job was to draw only some of them.',
    );
    expect(jobFramesText(job({}))).toBe("3 of the frames 125-250");
  });

  it("counts the range when it is whole, when none came and when the job did not finish", () => {
    expect(jobEndNotice(job({ framesDone: 126 })).body).toContain("126 of 126 frames are done.");
    expect(jobEndNotice(job({ framesDone: 0 })).body).toContain("0 of 126 frames are done.");
    expect(jobEndNotice(job({ state: "failed" })).body).toContain("3 of 126 frames are done.");
    expect(jobFramesText(job({ state: "running" }))).toBe("3/126 frames");
  });

  it("names no fraction of the range for a job whose frames lie far apart", () => {
    expect(jobFramesText(job({ state: "running", scattered: true }))).toBe(
      "3 of the frames 125-250",
    );
    expect(jobEndNotice(job({ state: "stopped", scattered: true })).body).toBe(
      'The render "s3 picks" on Lambda 1 was stopped. 3 of the frames 125 to 250 are there.',
    );
    const sync = { state: "partial" as const, same: 3, total: 126, conflicts: [] };
    expect(jobText(job({ sync, startedAt: 1 }), new Map(), { log: "" })).toContain(
      "On the director's computer: 3 of 3 finished frames, partial.",
    );
  });
});

describe("frames that are not on the director's computer", () => {
  const sync = { state: "none" as const, same: 0, total: 126, conflicts: [] };
  const text = (change: Partial<StudioJob>) =>
    jobText(job({ sync, startedAt: 1, ...change }), new Map(), { log: "" });

  it("says that they come by themselves, so that no agent starts another job for them", () => {
    const running = text({ state: "running", bringsBack: true });
    expect(running).toContain("copies finished frames there by itself");
    expect(running).toContain("Don't start another job for that.");
    expect(running).not.toContain("not copied back");
    expect(text({ state: "running", bringsBack: true, framesDone: 0 })).toContain(
      "None is finished yet.",
    );
    expect(text({ endedAt: 2, bringsBack: true, framesDone: 0 })).toContain("no finished frame");
  });

  it("says when nobody asked for them", () => {
    expect(text({ bringsBack: false })).toContain("does not copy them back by itself");
  });
});
