import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { StudioRental } from "../../../shared/studio";
import { GpuRentalSection, rentalOutlook } from "../GpuRentalSection";

const MINUTE = 60_000;
const rental = (change: Partial<StudioRental> = {}, task = {}): StudioRental => ({
  id: "r1",
  cloud: "lambda",
  name: "render-box",
  title: "4 × RTX A6000",
  region: "Dallas, Texas",
  hourlyUsd: 4.36,
  state: "ready",
  requestedAt: Date.now() - 30 * MINUTE,
  endsAt: Date.now() + 90 * MINUTE,
  capUsd: 8.72,
  costUsd: 1.82,
  endWhenDone: true,
  task: {
    taskId: "task-1",
    estimateUsd: 4.36,
    estimateMinutes: 60,
    stopsAt: Date.now() + 88 * MINUTE,
    warnsAt: Date.now() + 68 * MINUTE,
    ...task,
  },
  ...change,
});
const render = (rentals: StudioRental[]) =>
  renderToStaticMarkup(
    <GpuRentalSection rentals={rentals} expanded toggleSection={() => undefined} />,
  );

describe("the rented machine in the task panel", () => {
  it("is not there for a session that rented nothing", () => {
    expect(render([])).toBe("");
  });

  it("shows state, cost so far, budget and when the budget ends it", () => {
    const html = render([rental()]);
    expect(html).toContain("Running · 4 × RTX A6000 at Lambda");
    expect(html).toContain("$1.82 of $8.72");
    expect(html).toContain("The budget ends it in 1 h 28 min");
    expect(html).not.toContain("Keep the machine");
    expect(html).not.toContain("data-urgent");
  });

  it("says how far a start is", () => {
    const starting = (startup?: StudioRental["startup"]) =>
      render([rental({ state: "starting", startup })]);
    expect(starting("address")).toContain("Waiting for an address · 4 ×");
    expect(starting("booting")).toContain("Booting · 4 ×");
    expect(starting("connecting")).toContain("Connecting · 4 ×");
    expect(starting()).toContain("Starting · 4 ×");
  });

  it("stands out when the budget is nearly used up, and when the machine was kept", () => {
    expect(render([rental({}, { warnsAt: Date.now() - 1 })])).toContain("data-urgent");
    const kept = render([rental({}, { kept: "240 files are only on the machine." })]);
    expect(kept).toContain("Kept after the session: 240 files are only on the machine.");
    expect(kept).toContain("The budget ends it in");
  });

  it("offers to stop the countdown after the session", () => {
    const html = render([rental({}, { endingAt: Date.now() + 9 * MINUTE })]);
    expect(html).toContain("nothing is left to save");
    expect(html).toContain("Keep the machine");
  });

  it("says what it cost in the end, beside the estimate", () => {
    const html = render([rental({ state: "ended", costUsd: 3.9 })]);
    expect(html).toContain("Final cost $3.90 without tax; the estimate was $4.36.");
    expect(html).not.toContain("Studio &gt; Machines");
  });

  it("never calls an unconfirmed end done", () => {
    expect(render([rental({ state: "ending" })])).toContain("Ending, not confirmed yet");
    expect(rentalOutlook(rental({ state: "failed", error: "Sold out." }), 0)).toBe("Sold out.");
  });
});
