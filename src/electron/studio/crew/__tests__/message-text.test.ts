import { describe, expect, it } from "vitest";
import type { StudioJob } from "../../../../shared/studio";
import { jobEndNotice } from "../message-text";
import { jobFramesText } from "../status-text";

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
});
