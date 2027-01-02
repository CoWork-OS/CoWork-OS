/**
 * Machines, renders and the dialogs that spend money, drawn with the fixtures. What a click does
 * is covered through the pure parts; the repo has no DOM to click in.
 */
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioJob, StudioMachinesSnapshot, StudioRental } from "../../../../shared/studio";
import type { StudioActions, StudioRead } from "../../../state/film-studio-store";
import { CloudKeyForm, CloudSshKey } from "../CloudKeys";
import { EndMachineDialog, EndReview } from "../EndMachineDialog";
import * as answers from "../use-answer";
import { GpuMeters } from "../GpuMeters";
import { MachinesView, type MachinesViewProps } from "../MachinesView";
import {
  CloudMachines,
  describePresent,
  NewAddressDialog,
  withTypedAddress,
} from "../NewAddressDialog";
import { CodeNote, firstMachine, NewRenderDialog } from "../NewRenderDialog";
import { RentalPlan } from "../MachineCard";
import { RentalPlanDialog } from "../RentalPlanDialog";
import { LogText, RenderRow } from "../RenderRow";
import { Offers, RentDialog, RentForm, RentResult } from "../RentDialog";
import { filmSnapshot, machinesSnapshot, offers, STUDIO_NOW } from "./fixtures";
import { preview } from "./preview";

vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  // The server renderer has no portals; the dialog is drawn where it stands.
  createPortal: (children: ReactNode) => children,
}));

const noop = () => undefined;
const quietActions: StudioActions = {
  request: async () => ({ ok: false, error: "" }),
  isPending: () => false,
  errorOf: () => null,
  clearError: noop,
};
const failing = (key: string, error: string): StudioActions => ({
  ...quietActions,
  errorOf: (asked) => (asked === key ? error : null),
});
const live = <T,>(data: T | null, rest: Partial<StudioRead<T>> = {}): StudioRead<T> => ({
  data,
  error: null,
  loading: false,
  refresh: async () => undefined,
  ...rest,
});
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const draw = (element: ReactElement) => renderToStaticMarkup(element);

const view = (
  machines: StudioRead<StudioMachinesSnapshot>,
  change: Partial<MachinesViewProps> = {},
) =>
  draw(
    <MachinesView
      machines={machines}
      actions={quietActions}
      openSession={noop}
      openSettings={noop}
      notify={noop}
      filmId="film-1"
      snapshot={filmSnapshot()}
      intent={null}
      onIntentDone={noop}
      {...change}
    />,
  );
const page = (html: string) => `<div class="fs-page">${html}</div>`;
const rentalWith = (change: Partial<StudioRental>): StudioRental => ({
  ...machinesSnapshot().rentals[0],
  ...change,
});

beforeEach(() => {
  vi.useFakeTimers({ now: STUDIO_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("project jobs", () => {
  beforeEach(() => vi.stubGlobal("document", { body: null, visibilityState: "visible" }));
  afterEach(() => vi.unstubAllGlobals());
  it("starts a plain Linux command with no inherited uploads, frame fields or film scripts", () => {
    const snapshot = {
      ...filmSnapshot(),
      shots: [],
      serverFolder: "book-dir",
      film: {
        id: "book",
        workspaceId: "workspace",
        kind: "writing" as const,
        name: "Test book",
        brief: "",
        folder: "",
        paused: false,
        crewMachineIds: [],
        createdAt: 1,
        updatedAt: 1,
      },
    };
    const form = draw(
      <NewRenderDialog
        snapshot={snapshot}
        machines={machinesSnapshot()}
        shotId={null}
        actions={quietActions}
        onClose={noop}
        onStarted={noop}
      />,
    );
    expect(words(form)).toContain("New job");
    expect(words(form)).toContain("book-dir");
    expect(words(form)).toContain("No inputs will be sent");
    expect(form).not.toContain(snapshot.jobs[0].command);
    expect(words(form)).not.toMatch(/Frames|[Ss]hot |film's code|[Bb]lender/);
    const job: StudioJob = {
      ...snapshot.jobs[0],
      name: "Word count",
      frames: undefined,
      sendCode: false,
      shotId: null,
      seatId: null,
      command: "wc -w opening.md",
      upload: [],
      sync: { state: "none", same: 0, conflicts: [], total: 0 },
    };
    const row = draw(
      <RenderRow
        job={job}
        shotCode={undefined}
        seat={null}
        open
        onToggle={noop}
        actions={quietActions}
      />,
    );
    expect(words(row)).toContain("Server files");
  });
  it("shows that a running render became slower, and by how much", () => {
    const job: StudioJob = { ...filmSnapshot().jobs[0], state: "running", stalled: undefined };
    const row = (change: Partial<StudioJob>) =>
      words(
        draw(
          <RenderRow
            job={{ ...job, ...change }}
            shotCode="s1"
            seat={null}
            open
            onToggle={noop}
            actions={quietActions}
          />,
        ),
      );
    const text = row({ slower: { before: 21, now: 100 } });
    expect(text).toContain("Slower than before");
    expect(text).toMatch(/A frame takes about 100 s now\. Before it was 21 s/);
    expect(row({})).not.toContain("Slower than before");
  });
  it("keeps file retrieval available but prevents new work while a server is shutting down", () => {
    const [lambda, workshop] = machinesSnapshot().machines;
    const startBlocked = "This machine is shutting down. Choose another machine.";
    const closing = {
      ...lambda,
      startBlocked,
      reachable: "no" as const,
      error: "Connection timed out",
    };
    const data = machinesSnapshot({
      machines: [closing],
      rentals: [rentalWith({ state: "ending" })],
      alerts: [],
      accounts: [],
    });
    const text = words(view(live(data)));
    expect(text).toContain("Lambda has not confirmed the end yet");
    expect(text).not.toContain("Connection timed out");
    expect(text).not.toContain("Planned end in");
    expect(text).not.toContain("Ends when all frames are here");
    const form = (machines: StudioMachinesSnapshot) =>
      draw(
        <NewRenderDialog
          snapshot={filmSnapshot()}
          machines={machines}
          shotId={null}
          actions={quietActions}
          onClose={noop}
          onStarted={noop}
        />,
      );
    const noMachine = form(data);
    expect(words(noMachine)).toContain(startBlocked);
    expect(noMachine).not.toContain('value="machine-lambda"');
    const withAlternative = form({ ...data, machines: [closing, workshop] });
    expect(withAlternative).not.toContain('value="machine-lambda"');
    expect(withAlternative).toContain('value="machine-workshop"');
    const job = {
      ...filmSnapshot().jobs[0],
      frames: undefined,
      state: "finished" as const,
      exitCode: 0,
      lastLine: "CUDA complete",
      endedAt: STUDIO_NOW,
    };
    const row = words(
      draw(
        <RenderRow
          job={job}
          startBlocked={startBlocked}
          shotCode={undefined}
          seat={null}
          open
          onToggle={noop}
          actions={quietActions}
        />,
      ),
    );
    expect(row).toContain("Server files");
    expect(row).not.toContain("Run it again");
    expect(row).toContain(startBlocked);
    expect(row).toContain("Last saved log line");
    expect(row).toContain("CUDA complete");
    expect(row).toContain("Read log from server");
    expect(row).not.toContain("Reading the log");
    preview("closing-rental", page(view(live(data))));
  });

  it("says what really ends a machine when the hours cost more than the limit", () => {
    const now = Date.now();
    const plan = { requestedAt: now, endsAt: now + 4 * 3_600_000, hourlyUsd: 4.36, capUsd: 13.08 };
    const shown = (change: Partial<StudioRental>) => {
      const rental = { ...rentalWith({ ...plan, costUsd: 0, endWhenDone: false }), ...change };
      return {
        card: words(draw(<RentalPlan rental={rental} />)),
        dialog: words(
          draw(<RentalPlanDialog rental={rental} actions={quietActions} onClose={noop} />),
        ),
      };
    };
    // Lambda ends nothing at either limit.
    const lambda = shown({ cloud: "lambda" });
    expect(lambda.card).toMatch(/Planned end in (4 h|3 h 59 min), not automatic/);
    expect(lambda.dialog).toMatch(/The alert comes in .* It does not end the machine\./);
    expect(lambda.dialog).toContain("Move the alert to $17.44");

    const runpod = shown({ cloud: "runpod" });
    expect(runpod.card).toMatch(/Ends in (3 h|2 h 59 min), when \$13\.08 is used up/);
    expect(runpod.dialog).toContain("The cost limit ends it earlier");
    expect(runpod.dialog).toContain("Raise the limit to $17.44");

    // A session's machine is ended at its budget by CoWork OS, also on Lambda.
    const task = {
      taskId: "task",
      estimateUsd: 13,
      estimateMinutes: 180,
      stopsAt: now + 3 * 3_600_000,
      warnsAt: now + 2 * 3_600_000,
    };
    const session = shown({ cloud: "lambda", task });
    expect(session.dialog).toContain("Cost at most");
    expect(session.dialog).toContain("when $13.08 is used up");
    expect(shown({ cloud: "runpod", capUsd: 20 }).card).not.toContain("used up");
  });

  it("shows a planned end that CoWork OS carries out, and what an end waits for", () => {
    const card = (change: Partial<StudioRental>) =>
      words(draw(<RentalPlan rental={rentalWith(change)} />));
    const dialog = (change: Partial<StudioRental>) =>
      words(
        draw(
          <RentalPlanDialog rental={rentalWith(change)} actions={quietActions} onClose={noop} />,
        ),
      );
    expect(card({})).toContain("not automatic");
    expect(card({ endOnTime: true })).not.toContain("not automatic");
    expect(card({ notDoneBecause: "No render has run on it." })).toContain(
      "Ends when all frames are here. Not yet: No render has run on it.",
    );
    expect(card({ endOnTime: true, lateBecause: "render s1 still runs there." })).toContain(
      "Not ended yet: render s1 still runs there.",
    );
    expect(dialog({})).toContain("Files that are only on it are lost.");
    expect(dialog({})).toContain("Lambda does not end it by itself");
    expect(dialog({ endOnTime: true })).toContain("it waits for that, warns you");
    expect(dialog({ cloud: "runpod" })).not.toContain("End it at the planned end");
  });

  it("keeps plan edits independent of frame completion in a non-film project", () => {
    const html = draw(
      <RentalPlanDialog
        rental={rentalWith({ canEndWhenDone: false, endWhenDone: false })}
        actions={quietActions}
        onClose={noop}
      />,
    );
    expect(words(html)).not.toContain("every frame");
    expect(words(html)).toContain("Retrieve project files");
  });
});

describe("machines page", () => {
  beforeEach(() => vi.stubGlobal("document", { body: null, visibilityState: "visible" }));
  afterEach(() => vi.unstubAllGlobals());

  it("shows machines, money, renders, sign-ins and clouds", () => {
    const html = view(live(machinesSnapshot()));
    const text = words(html);
    expect(text).toMatch(
      /\$4\.36 an hour for what is rented here \$1\.10 an hour for machines you added \$34\.45 today \$127\.90 in \w+ of at most \$200/,
    );
    expect(text).toMatch(/Lambda 1 4 × RTX A6000 \$4\.36\/h/);
    expect(text).toMatch(/\$34\.45 , spending alert \$55\.00 Planned end in 4 h/);
    expect(text).toContain("Ends when all frames are here");
    expect(text).toContain("Old server does not answer. The connection timed out.");
    expect(text).toMatch(/Old server does not answer.* Remove… New address… Try again/);
    expect(text).toMatch(/Work account Codex 0\.98\.0 · Lambda 1 · ChatGPT/);
    expect(text).toContain("Not signed in");
    expect(text).toMatch(/Shadeform .*No key Connect/);
    expect(text).toContain("No new frames");
    preview("machines", page(html));
  });

  it("keeps the card of a machine that is past its end but still works", () => {
    const data = machinesSnapshot();
    data.machines = data.machines.map((machine) =>
      machine.rentalId ? { ...machine, startBlocked: "It is past its planned end." } : machine,
    );
    data.rentals = [{ ...data.rentals[0], endOnTime: true, lateBecause: "render s1 still runs." }];
    const text = words(view(live(data)));
    expect(text).toContain("Mean load");
    expect(text).toContain("Not ended yet: render s1 still runs.");
    expect(text).not.toContain("Not yet:");
  });

  it("shows the unknown hourly price in the job picker", () => {
    const rental = rentalWith({ recovered: true, hourlyUsd: 0, capUsd: 0, costUsd: 0 });
    const [lambda] = machinesSnapshot().machines;
    const data = machinesSnapshot({
      machines: [{ ...lambda, rentalId: rental.id, hourlyUsd: 0 }],
      rentals: [rental],
      runningHourlyUsd: 0,
      monthUsd: 0,
      todayUsd: 0,
    });
    const form = (machines: StudioMachinesSnapshot) =>
      draw(
        <NewRenderDialog
          snapshot={filmSnapshot()}
          machines={machines}
          shotId={null}
          actions={quietActions}
          onClose={noop}
          onStarted={noop}
        />,
      );
    expect(words(form(data))).not.toContain("$0.00/h");
    expect(words(form(data))).toContain("Rate unknown");
    expect(
      words(form({ ...data, machines: [{ ...data.machines[0], hourlyUsd: undefined }] })),
    ).toContain("Rate unknown");
    expect(
      words(form({ ...data, machines: [{ ...data.machines[0], hourlyUsd: 3.25 }] })),
    ).toContain("$3.25/h");
  });

  it("shows a missing rental rate as unknown on the machine, plan and end review", () => {
    const rental = rentalWith({ recovered: true, hourlyUsd: 0, capUsd: 0, costUsd: 0 });
    const data = machinesSnapshot({
      rentals: [rental],
      runningHourlyUsd: 0,
      monthUsd: 0,
      todayUsd: 0,
    });
    const html = view(live(data));
    preview("machines-rate-unknown", page(html));
    const text = words(html);
    expect(text).toContain("Rental rate unknown");
    expect(text).toContain("Cost unknown");
    expect(text).not.toContain("$0.00");
    const planHtml = draw(
      <RentalPlanDialog rental={rental} actions={quietActions} onClose={noop} />,
    );
    preview("plan-rate-unknown", planHtml);
    const plan = words(planHtml);
    expect(plan).toContain("hourly price is unknown");
    expect(plan).not.toContain("$0.00");
    const review = {
      reviewId: "review",
      rentalId: rental.id,
      costUsd: 0,
      runningJobs: [],
      unsaved: [],
    };
    const ending = words(draw(<EndReview review={review} rental={rental} />));
    expect(ending).toContain("hourly price is unknown");
    expect(ending).not.toContain("$0.00");
  });

  it("keeps eight cards in rows, and shows unknown as unknown", () => {
    const [lambda] = machinesSnapshot().machines;
    const gpus = Array.from({ length: 8 }, (_, index) => ({
      ...lambda.gpus[index % 4],
      index,
    }));
    const html = draw(<GpuMeters gpus={gpus} />);
    expect(html).toContain('data-columns="2"');
    expect(html.match(/<li class="fs-gpu"/g)).toHaveLength(8);
    expect(words(html)).toMatch(/3 – 31 \/ 48 GB –/);
    const stale = words(draw(<GpuMeters gpus={gpus.slice(0, 1)} stale />));
    expect(stale).toMatch(/0 – – \/ 48 GB –/);
    const eight = machinesSnapshot({ machines: [{ ...lambda, gpus }], rentals: [] });
    preview("machines-eight", page(view(live(eight))));
  });

  it("lists a rental without a clear answer with its price and what it may cost", () => {
    const unknown = rentalWith({
      id: "r2",
      name: "Lambda 2",
      state: "unknown",
      machineId: undefined,
    });
    const ended = rentalWith({ id: "r3", name: "Lambda 0", state: "ended", endedAt: STUDIO_NOW });
    const text = words(
      view(live(machinesSnapshot({ rentals: [...machinesSnapshot().rentals, unknown, ended] }))),
    );
    expect(text).toMatch(
      /Lambda 2 .*No clear answer Lambda gave no clear answer\. The machine may/,
    );
    expect(text).toMatch(/Earlier rentals 1 Lambda 0 Ended/);
    expect(text).toContain("2 rented machines");
  });

  it("asks for trust with the fingerprint in view", () => {
    const [lambda] = machinesSnapshot().machines;
    const machine = {
      ...lambda,
      gpus: [],
      reachable: "needs_trust" as const,
      hostKeyReview: {
        issue: "unknown" as const,
        keyType: "ssh-ed25519",
        fingerprint: "SHA256:abc",
      } as NonNullable<typeof lambda.hostKeyReview>,
    };
    const text = words(view(live(machinesSnapshot({ machines: [machine] }))));
    expect(text).toMatch(/first connection .*SHA256:abc .*Trust this machine/);
  });

  it("tells loading, failing and empty apart", () => {
    expect(words(view(live<StudioMachinesSnapshot>(null, { loading: true })))).toContain(
      "Loading machines…",
    );
    const old = words(view(live(machinesSnapshot(), { error: "No answer." })));
    expect(old).toMatch(/These readings may be out of date\. No answer\./);
    expect(old).toContain("Workshop");
    const none = machinesSnapshot({
      machines: [],
      rentals: [],
      accounts: [],
      alerts: [],
      jobs: [],
      monthUsd: 0,
      monthLimitUsd: undefined,
    });
    const empty = view(live(none), { snapshot: null, filmId: null });
    expect(words(empty)).toMatch(/No machines yet .*Add your own in Settings Rent a GPU…/);
    expect(words(empty)).not.toContain("an hour now");
    preview("machines-empty", page(empty));
  });

  it("offers a new render only inside a film", () => {
    expect(words(view(live(machinesSnapshot())))).toContain("New render");
    const alone = view(live(machinesSnapshot()), { snapshot: null, filmId: null });
    expect(words(alone)).not.toContain("New render");
  });
});

describe("a render", () => {
  const row = (id: string, change = {}, open = true) => {
    const job = filmSnapshot().jobs.find((entry) => entry.id === id);
    if (!job) throw new Error(id);
    return draw(
      <ul className="fs-list">
        <RenderRow
          job={{ ...job, ...change }}
          shotCode="s4"
          seat={null}
          hourlyUsd={4.36}
          actions={quietActions}
          open={open}
          onToggle={noop}
        />
      </ul>,
    );
  };

  it("shows what is drawn and what is here", () => {
    const html = row("job-s4");
    expect(words(html)).toMatch(/48 \/ 144/);
    expect(words(html)).toContain("Stop render…");
    expect(html).toContain('aria-expanded="true"');
    preview("render-open", page(`<div class="fs-machines">${html}</div>`));
  });

  it("identifies card zero and distinguishes short paid jobs from an unknown price", () => {
    const short = {
      gpus: [0],
      startedAt: STUDIO_NOW,
      endedAt: STUDIO_NOW,
      state: "finished",
      exitCode: 0,
      frames: undefined,
      costUsd: 0,
    };
    const html = row("job-s2", short);
    const text = words(html);
    expect(text).toContain("GPU IDs 0");
    expect(text).toContain("&lt;1 s");
    expect(text).toContain("&lt;$0.01");
    expect(text).not.toContain("$0.00");
    expect(html).toContain("Estimated cost for job time only");
    const noPrice = words(row("job-s2", { ...short, costUsd: undefined, gpus: [] }));
    expect(noPrice).not.toContain("$");
    expect(noPrice).toContain("All it finds");
    const longer = words(
      row("job-s2", { ...short, gpus: [0, 2], costUsd: 0.05, startedAt: STUDIO_NOW - 45000 }),
    );
    expect(longer).toContain("GPU IDs 0, 2");
    expect(longer).toContain("45 s $0.05");
    preview("short-paid-job", page(`<div class="fs-machines">${html}</div>`));
  });

  it("never says it is saved before it is verified", () => {
    expect(words(row("job-s2"))).toContain("All 108 frames are here and identical");
    expect(words(row("job-s4"))).not.toContain("identical");
  });

  it("asks before it replaces frames that differ", () => {
    const sync = {
      state: "conflict",
      total: 108,
      same: 106,
      conflicts: ["0101.exr", "0102.exr"],
    };
    const text = words(row("job-s2", { sync }));
    expect(text).toMatch(/2 frames here differ .*0101\.exr, 0102\.exr .*Use the machine's frames…/);
  });

  it("offers nothing on a machine that is gone", () => {
    const sync = { state: "partial", total: 144, same: 40, conflicts: [], at: 1 };
    const job = {
      ...filmSnapshot().jobs[0],
      state: "finished" as const,
      sync: sync as unknown as StudioJob["sync"],
    };
    const html = draw(
      <RenderRow
        job={job}
        machineGone
        {...{ shotCode: "s4", seat: null, open: true }}
        actions={quietActions}
        onToggle={noop}
      />,
    );
    expect(words(html)).toContain("The machine is gone; 40 of 48 finished frames are here");
    expect(words(html)).not.toMatch(/Bring|Draw what|Run it again|Fetching/);
  });

  it("starts one that never began from a filled in form, or at once outside its film", () => {
    const failed = { state: "failed", framesDone: undefined, exitCode: undefined };
    const job = { ...filmSnapshot().jobs[0], ...failed } as StudioJob;
    const props = { job, shotCode: "s4", seat: null, open: true, onToggle: noop };
    const html = draw(<RenderRow {...props} actions={quietActions} onPrepare={noop} />);
    expect(words(html)).toContain("Start it anew…");
    expect(words(html)).not.toContain("Draw what is missing");
    expect(words(html)).toContain("Files sent The film's code, assets/town.blend");
    expect(html).toContain('aria-valuetext="Not counted yet, 144 frames in all"');
    expect(html).not.toContain("aria-valuenow");
    const alone = draw(<RenderRow {...props} actions={quietActions} />);
    expect(words(alone)).toContain("Start it again");
    expect(alone).toContain("Sends its files as they are now");
  });

  it("does not offer to run a command again that already runs again", () => {
    const job = { ...filmSnapshot().jobs[0], state: "failed", exitCode: 1 } as StudioJob;
    const props = { job, shotCode: "s4", seat: null, open: true, onToggle: noop };
    expect(words(draw(<RenderRow {...props} actions={quietActions} />))).toContain(
      "Draw what is missing",
    );
    const again = words(draw(<RenderRow {...props} again actions={quietActions} />));
    expect(again).toContain("Another run of this render is at work.");
    expect(again).not.toContain("Draw what is missing");
  });

  it("shows a log as text", () => {
    const html = draw(<LogText name="s4" log={"<img src=x onerror=alert(1)>"} bytes={9_000_000} />);
    expect(html).not.toContain("<img");
    expect(words(html)).toContain("The end of a log of");
  });
});

describe("dialogs", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { body: null, visibilityState: "visible" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("fills in a render that never started, also its machine", () => {
    const failed = { state: "failed", framesDone: undefined, exitCode: undefined };
    const dialog = draw(
      <NewRenderDialog
        snapshot={filmSnapshot()}
        machines={machinesSnapshot()}
        shotId="shot-4"
        repeat={{ ...filmSnapshot().jobs[0], ...failed } as StudioJob}
        actions={quietActions}
        onClose={noop}
        onStarted={noop}
      />,
    );
    expect(dialog).toMatch(/<option value="machine-lambda" selected="">/);
    expect(words(dialog)).toContain("never started. Its command and files are filled in below.");
    expect(dialog).toMatch(/<textarea[^>]*>\s*assets\/town\.blend<\/textarea>/);
  });

  const newRender = (shotId: string | null, change: Partial<StudioJob> = {}) =>
    draw(
      <NewRenderDialog
        snapshot={{
          ...filmSnapshot(),
          jobs: filmSnapshot().jobs.map((job) => ({ ...job, ...change })),
        }}
        machines={machinesSnapshot()}
        shotId={shotId}
        actions={quietActions}
        onClose={noop}
        onStarted={noop}
      />,
    );

  it("fills in the last render of the shot, but no machine that costs money", () => {
    const html = newRender("shot-4");
    expect(html).toMatch(/<option value="" selected="">Choose a machine/);
    expect(words(html)).toContain("Command and files are from");
    preview("dialog-new-render", html);
    const { machines } = machinesSnapshot();
    expect(firstMachine(machines)).toBe("");
    expect(firstMachine([machines[0]])).toBe("");
    expect(firstMachine([machines[1]])).toBe("machine-workshop");
  });

  it("sends the film's code unless it is switched off, and says what does not go along", () => {
    const html = newRender("shot-4");
    expect(html).toMatch(/<input[^>]*checked=""[^>]*\/><span>Send the film&#x27;s code/);
    expect(words(html)).toContain("Add .blend files, textures and models here.");
    expect(words(html)).not.toMatch(/not sent\.|No files are sent/);
    const off = { sendCode: false, seatId: null };
    expect(words(newRender("shot-4", off))).toContain("The film's code is not sent.");
    expect(words(newRender("shot-4", { ...off, upload: [] }))).toContain(
      "No files are sent. The machine draws with what it already has.",
    );
  });

  it("says how much code goes along, and what stays here", () => {
    const note = (props: Partial<Parameters<typeof CodeNote>[0]>) =>
      words(draw(<CodeNote code={null} error={null} {...props} />));
    expect(note({})).toContain("Counting scripts and settings…");
    expect(note({ error: "More than 2,000 files." })).toContain("More than 2,000 files.");
    const one = note({ code: { files: 1, bytes: 480 } });
    expect(one).toContain("1 file with scripts, settings and notes, 480 B in all.");
    expect(one).not.toContain("Not sent");
    const leftOut = (files: number) =>
      note({ code: { files: 12, bytes: 48_000, leftOut: { files, example: "track.json" } } });
    expect(leftOut(1)).toContain("Not sent: track.json. Files over 2 MB");
    expect(leftOut(3)).toContain("Not sent: track.json and 2 other files.");
  });

  it("asks to change a command that drew another shot", () => {
    expect(words(newRender("shot-4", { shotId: "shot-3" }))).toContain(
      "This command drew something else. Change it for s4.",
    );
    expect(words(newRender("shot-4"))).not.toContain("drew something else");
  });

  it("shows offers with the price and chooses none", () => {
    const answer = {
      data: {
        offers: offers(),
        problems: [{ cloud: "runpod" as const, message: "The key was refused." }],
        at: STUDIO_NOW,
      },
      error: null,
      loading: false,
      refresh: async () => undefined,
    };
    const html = draw(
      <Offers answer={answer} filters={new Set()} onFilters={noop} onChoose={noop} />,
    );
    const text = words(html);
    expect(text).toContain("Runpod: The key was refused.");
    expect(text).toMatch(/RTX A6000 48 GB each Ray tracing 4 cards California · Lambda/);
    expect(text).toMatch(/\$4\.36\/h \$1\.09 a card Choose/);
    expect(text).toContain("Container, not a full machine");
    expect(text).toMatch(/Sold out · Lambda/);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).not.toContain('aria-pressed="true"');
    preview("rent-offers", `<div class="fs-page">${html}</div>`);
  });

  it("asks for a key first when there is none", () => {
    const clouds = machinesSnapshot().clouds.map((cloud) => ({ ...cloud, hasKey: false }));
    const html = draw(
      <RentDialog
        snapshot={machinesSnapshot({ clouds })}
        filmId={null}
        actions={quietActions}
        onClose={noop}
      />,
    );
    expect(words(html)).toMatch(/API key of Lambda .*Connect Lambda/);
    expect(html).toContain('type="password"');
  });

  const rentForm = (actions = quietActions, offer = offers()[0], snapshot = machinesSnapshot()) =>
    draw(
      <RentForm
        offer={offer}
        snapshot={snapshot}
        filmId="film-1"
        actions={actions}
        onBack={noop}
        onPriceChanged={noop}
        onClose={noop}
      />,
    );

  it("explains the block on new rentals only when an unknown rate prevents checking a limit", () => {
    const data = machinesSnapshot({
      rentals: [rentalWith({ recovered: true, hourlyUsd: 0, capUsd: 0 })],
      monthLimitUsd: 100,
      monthUsd: 0,
    });
    const blocked = rentForm(quietActions, offers()[0], data);
    expect(words(blocked)).toContain("Wait for its price");
    expect(blocked).toMatch(/<button[^>]*disabled[^>]*>[^<]*Rent for/);
    const allowed = rentForm(quietActions, offers()[0], { ...data, monthLimitUsd: undefined });
    expect(words(allowed)).not.toContain("Wait for its price");
    expect(words(allowed)).toContain("total is incomplete");
    expect(allowed).not.toMatch(/<button[^>]*disabled[^>]*>[^<]*Rent for/);
  });

  it("spends nothing on an Enter in a field", () => {
    for (const html of [
      rentForm(),
      draw(<RentalPlanDialog rental={rentalWith({})} actions={quietActions} onClose={noop} />),
    ]) {
      expect(html).not.toContain("<form");
      expect(html).not.toContain('type="submit"');
    }
  });

  it("separates the estimate and the Lambda spending alert before the order", () => {
    const html = rentForm();
    const text = words(html);
    expect(html).toContain('value="Lambda 2"');
    expect(text).toMatch(/\$34\.88 Estimated at \$4\.36 an hour for 8 h/);
    expect(text).toContain("Spending alert, in dollars");
    expect(text).not.toContain("Cost at most");
    expect(text).not.toContain("Planned at most");
    expect(words(rentForm(quietActions, offers()[2]))).toContain("Cost at most, in dollars");
    expect(text).toContain("$127.90 spent this month of your limit of $200");
    expect(text).toContain("Lambda does not end it by itself.");
    expect(text).toContain("erases everything on its disk");
    expect(text).toContain("Rent for $4.36 an hour");
    expect(html).not.toContain('checked=""');
    preview("dialog-rent", html);
    expect(words(rentForm(quietActions, offers()[2]))).toMatch(/Runpod switches it off/);
  });

  it("does not react twice while the provider is asked", () => {
    const html = rentForm({ ...quietActions, isPending: (key) => key === "rent" });
    expect(html).toMatch(/fs-button primary[^>]*aria-disabled="true"/);
    expect(words(html)).toContain("Asking Lambda. It is asked once");
    // Outside the part that scrolls.
    expect(html).toMatch(/fs-modal-notice[^]*Asking Lambda/);
    // The new machine is in the list by then, under the very name in the field.
    expect(words(html)).not.toContain("already a machine");
    expect(words(rentForm(failing("rent", "The monthly limit is $200.")))).toContain(
      "The monthly limit is $200.",
    );
  });

  it("tells refused from unknown", () => {
    const result = (change: Partial<StudioRental>) =>
      words(draw(<RentResult rental={rentalWith(change)} onBack={noop} onClose={noop} />));
    expect(result({ state: "failed", error: "No capacity." })).toMatch(
      /Lambda 1 was not rented .*No capacity\. .*Other offers/,
    );
    const unknown = result({ state: "unknown" });
    expect(unknown).toMatch(/Lambda gave no clear answer .*may be costing you \$4\.36 an hour/);
    expect(unknown).not.toContain("Other offers");
  });

  it("shows running jobs, unsaved frames and what is erased before a machine is ended", () => {
    const review = {
      reviewId: "a".repeat(64),
      rentalId: "rental-1",
      runningJobs: [{ id: "j1", name: "s4 final" }],
      unsaved: [{ id: "j1", name: "s4 final", missing: 103 }],
      costUsd: 34.45,
    };
    const html = draw(<EndReview review={review} rental={rentalWith({})} />);
    expect(words(html)).toMatch(
      /1 render still running s4 final 103 frames not here yet s4 final 103 missing .*erases the machine with everything on its disk.*\$34\.45/,
    );
    const dialog = draw(
      <EndMachineDialog rental={rentalWith({})} version="" actions={quietActions} onClose={noop} />,
    );
    expect(words(dialog)).toMatch(/End Lambda 1\? .*Counting what is not saved…/);
    expect(dialog).toMatch(/fs-button danger[^>]*aria-disabled="true"/);
    const ordered = words(
      draw(
        <EndMachineDialog
          rental={rentalWith({})}
          version=""
          actions={{ ...quietActions, isPending: (key) => key === "rental-end:rental-1" }}
          onClose={noop}
        />,
      ),
    );
    expect(ordered).toContain("Closing this window won’t cancel the request.");
    expect(ordered).not.toContain("Keep the machine");
    preview("dialog-end", dialog.replace(/<p class="fs-loading[^]*?<\/p>/, html));
  });

  it("names each kind of loss before a machine is ended", () => {
    const review = (change: Partial<Parameters<typeof EndReview>[0]["review"]>) =>
      words(
        draw(
          <EndReview
            review={{
              reviewId: "a".repeat(64),
              rentalId: "rental-1",
              runningJobs: [],
              unsaved: [],
              costUsd: 1,
              ...change,
            }}
            rental={rentalWith({})}
          />,
        ),
      );
    const cards = { id: "cards", name: "Work on 1 card that CoWork OS did not start" };
    const alone = review({ runningJobs: [cards] });
    expect(alone).toMatch(/Still at work Work on 1 card that CoWork OS did not start/);
    expect(alone).not.toMatch(/render still|renders still|No render runs/);
    const jobs = ["a", "b"].map((id) => ({ id, name: `render ${id}` }));
    expect(review({ runningJobs: [...jobs, cards] })).toMatch(
      /2 renders still running render a render b Other work there Work on 1 card/,
    );

    const job = { id: "a", name: "render a", missing: 0 };
    expect(review({ unsaved: [job] })).toMatch(
      /Frames that are not checked yet render a not checked/,
    );
    expect(review({ unsaved: [{ ...job, missing: 1 }] })).toMatch(
      /1 frame not here yet render a 1 missing/,
    );
    const files = { id: "files:f:base:x", name: "scene.py is only on the machine", missing: 0 };
    const lost = review({ unsaved: [files] });
    expect(lost).toMatch(/Files that would be lost scene\.py is only on the machine/);
    expect(lost).not.toMatch(/checked|frame/i);
    const unknown = {
      id: "files",
      name: "The files on the machine; CoWork OS can't look",
      missing: 0,
    };
    expect(review({ unsaved: [unknown] })).toContain("Files not compared The files on");
    const partial = review({ unsaved: [unknown, files] });
    expect(partial).toContain("Files that would be lost scene.py is only on the machine");
    expect(partial).toContain("Files not compared The files on");
  });

  it("asks the person to acknowledge an unchecked disk on a recovered machine", () => {
    const read = vi.spyOn(answers, "useStudioAnswer");
    try {
      read.mockReturnValue({
        data: {
          reviewId: "a".repeat(64),
          rentalId: "rental-1",
          runningJobs: [],
          unsaved: [{ id: "files", name: "CoWork OS cannot check this disk.", missing: 0 }],
          costUsd: 0,
        },
        error: null,
        reading: false,
        loading: false,
        refresh: async () => {},
      });
      const rental = rentalWith({
        recovered: true,
        machineId: undefined,
        hourlyUsd: 0,
        canEndWhenDone: false,
      });
      const html = draw(
        <EndMachineDialog rental={rental} version="fresh" actions={quietActions} onClose={noop} />,
      );
      expect(words(html)).toContain("Files not compared");
      expect(words(html)).toContain("End it without knowing");
      expect(words(html)).not.toMatch(/no running jobs|no render|\$0\.00/i);
      expect(html).toContain('type="checkbox"');
    } finally {
      read.mockRestore();
    }
  });

  it("disables ending throughout a refresh, including with a previous clean result", () => {
    const read = vi.spyOn(answers, "useStudioAnswer");
    const dialog = () =>
      draw(
        <EndMachineDialog
          rental={rentalWith({})}
          version="fresh"
          actions={quietActions}
          onClose={noop}
        />,
      );
    const old = {
      data: {
        reviewId: "a".repeat(64),
        rentalId: "rental-1",
        runningJobs: [],
        unsaved: [],
        costUsd: 1,
      },
      error: null,
      reading: true,
      loading: false,
      refresh: async () => {},
    };
    try {
      read.mockReturnValue(old);
      const html = dialog();
      expect(html).toMatch(/fs-button danger[^>]*aria-disabled="true"/);
      expect(words(html)).toContain("Counting what is not saved");
      expect(words(html)).not.toContain("No render runs");
      read.mockReturnValue({ ...old, reading: false, error: "Offline" });
      const unknown = words(dialog());
      expect(unknown).toContain("End it without knowing");
      expect(unknown).not.toContain("No render runs");
    } finally {
      read.mockRestore();
    }
  });

  it("describes project jobs without calling them renders in the end review", () => {
    const html = draw(
      <EndReview
        review={{
          reviewId: "a".repeat(64),
          rentalId: "rental-1",
          runningJobs: [{ id: "job-1", name: "Index book" }],
          unsaved: [],
          costUsd: 1,
        }}
        rental={rentalWith({ canEndWhenDone: false })}
      />,
    );
    expect(words(html)).toContain("1 job still running Index book");
  });

  it("shows price and cost where the plan is changed", () => {
    const html = draw(
      <RentalPlanDialog rental={rentalWith({})} actions={quietActions} onClose={noop} />,
    );
    expect(words(html)).toContain("It costs $4.36 an hour and has cost $34.45 so far.");
    expect(html).toContain('value="12"');
    expect(html).toContain('value="55"');
    expect(words(html)).toContain("Planned end in 4 h");
    expect(words(html)).toContain("Spending alert, in dollars");
    expect(words(html)).not.toContain("Cost at most");
  });

  it("says that the limit ends a machine before its hours are over", () => {
    const plan = (cloud: StudioRental["cloud"]) =>
      words(
        draw(
          <RentalPlanDialog
            rental={rentalWith({ cloud, capUsd: 43.6 })}
            actions={quietActions}
            onClose={noop}
          />,
        ),
      );
    expect(plan("runpod")).toMatch(
      /It ends in 2 h all the same, when \$43\.60 is used up\. .*Raise the limit to \$52\.32/,
    );
    expect(plan("lambda")).not.toContain("all the same");
  });

  it("keeps a key out of the page", () => {
    const html = draw(
      <CloudKeyForm
        cloud="lambda"
        actions={failing("cloud-key:lambda", "Lambda refused the key.")}
        onSaved={noop}
      />,
    );
    expect(html).toContain('autoComplete="off"');
    expect(words(html)).toContain("Lambda refused the key.");
  });
});

describe("a new address", () => {
  beforeEach(() => vi.stubGlobal("document", { body: null, visibilityState: "visible" }));
  afterEach(() => vi.unstubAllGlobals());
  const answer = {
    machines: [
      {
        cloud: "lambda" as const,
        instanceId: "i-1",
        name: "trainer-2",
        title: "8 × A100",
        region: "us-west-1",
        address: "ubuntu@198.51.100.7",
        hourlyUsd: 14.32,
      },
      { cloud: "lambda" as const, instanceId: "i-2", name: "next" },
    ],
    present: { state: "gone" as const },
    searched: ["lambda" as const],
    problems: [],
  };
  const list = (change: Partial<Parameters<typeof CloudMachines>[0]> = {}) =>
    words(
      draw(
        <CloudMachines
          machine={{ address: "ubuntu@192.0.2.10" }}
          data={answer}
          error={null}
          loading={false}
          pendingId={null}
          onChoose={noop}
          onRetry={noop}
          {...change}
        />,
      ),
    );

  it("offers the machines of the account and waits for one that starts", () => {
    const text = list();
    expect(text).toContain("Lambda lists no machine at ubuntu@192.0.2.10.");
    expect(text).toMatch(/trainer-2 8 × A100 · us-west-1 · ubuntu@198\.51\.100\.7 \$14\.32\/h Use/);
    expect(text).toMatch(/next\s+Starting…/);
    expect(text.match(/Use this one/g)).toHaveLength(1);
  });

  it("says that a machine is closed only when the accounts could tell", () => {
    const say = (present: Parameters<typeof describePresent>[0]["present"]) =>
      describePresent({ ...answer, present }, "a");
    expect(say({ state: "unknown" })).toBeNull();
    expect(say({ state: "running", cloud: "lambda" })).toContain("may go on costing money");
    expect(say({ state: "broken", cloud: "lambda" })).toContain("may not come back");
    expect(list({ data: null, error: "No answer." })).toContain("can't be read. No answer.");
  });

  it("does not say that nothing runs when a machine may lack an SSH address", () => {
    expect(list({ data: { ...answer, machines: [] } })).toContain(
      "No other machine with an SSH address runs there.",
    );
  });

  it("drops the old port and trusted key, and keeps the saved key file", () => {
    const saved = {
      id: "m-1",
      name: "trainer",
      host: "192.0.2.10",
      user: "root",
      port: 2222,
      identityFile: "~/.ssh/own.pem",
      hostKey: "ssh-ed25519 old",
      hourlyUsd: 2,
    };
    const typed = { host: "203.0.113.5", user: "ubuntu", identityFile: "example.pem" };
    const next = withTypedAddress(saved, typed);
    expect(next).toEqual({
      id: "m-1",
      name: "trainer",
      host: "203.0.113.5",
      user: "ubuntu",
      identityFile: "~/.ssh/own.pem",
      hourlyUsd: 2,
    });
    expect(withTypedAddress(saved, { host: "203.0.113.5", port: 22001 }).port).toBe(22001);
    const { identityFile: _none, ...keyless } = saved;
    expect(withTypedAddress(keyless, typed).identityFile).toBe("example.pem");
  });

  it("takes a typed address with no cloud connected", () => {
    const data = machinesSnapshot();
    const text = words(
      draw(
        <NewAddressDialog
          machine={{ ...data.machines[0], runningJobs: 2 }}
          clouds={data.clouds.map((cloud) => ({ ...cloud, hasKey: false }))}
          actions={quietActions}
          onClose={noop}
          onMoved={noop}
        />,
      ),
    );
    expect(text).toContain("Find it in my account…");
    expect(text).toContain("Or enter the new address");
    expect(text).toContain("2 jobs may still run at the old address.");
    expect(text).not.toContain("Look again");
  });
});

describe("the SSH key for rented machines", () => {
  const account = { cloud: "lambda", hasKey: true, endsItself: false } as const;
  const key = (sshKey?: { file: string; name?: string }, actions: StudioActions = quietActions) =>
    draw(<CloudSshKey account={{ ...account, sshKey }} candidates={[]} actions={actions} />);

  it("is CoWork OS's own until the person chooses one", () => {
    expect(words(key())).toContain("SSH key for new machines CoWork OS's own key");
  });

  it("shows the file, and the other name the provider knows it by", () => {
    expect(words(key({ file: "/keys/render.pem", name: "laptop" }))).toContain(
      "render.pem, known there as laptop",
    );
    expect(words(key({ file: "/keys/laptop", name: "laptop" }))).not.toContain("known there");
  });

  it("says why a key was refused", () => {
    const refused = "Lambda does not know the key render.pem.";
    expect(words(key(undefined, failing("cloud-ssh-key:lambda", refused)))).toContain(refused);
  });

  it("describes a session's rental by its budget, which ends it", () => {
    const now = STUDIO_NOW;
    const html = view(
      live({
        ...machinesSnapshot(),
        rentals: machinesSnapshot().rentals.map((rental) => ({
          ...rental,
          state: "starting" as const,
          machineId: undefined,
          task: {
            taskId: "task-1",
            estimateUsd: 4,
            estimateMinutes: 60,
            stopsAt: now + 3_600_000,
            warnsAt: now + 3_000_000,
          },
        })),
      }),
    );
    expect(words(html)).toContain("The session's budget ends it in");
    expect(words(html)).not.toContain("spending alert");
  });
});
