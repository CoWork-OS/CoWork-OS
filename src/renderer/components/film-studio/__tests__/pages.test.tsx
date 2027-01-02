/**
 * Every page of the Studio drawn with the fixtures. With STUDIO_PREVIEW=<folder> it also writes
 * them as HTML files with the app's styles, to look at in a browser without starting the app.
 */
import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StudioFilmSnapshot, StudioMachinesSnapshot } from "../../../../shared/studio";
import type { InputRequest } from "../../../../shared/types";
import type { StudioActions, StudioRead } from "../../../state/film-studio-store";
import { FilmHeader } from "../FilmHeader";
import { FilmStrip } from "../FilmStrip";
import { FilmPage, type StudioPlace } from "../FilmStudioView";
import { FoundShots } from "../FindShots";
import { NewFilmDialog } from "../NewFilmDialog";
import {
  Button,
  Dialog,
  EmptyState,
  InlineError,
  ProgressBar,
  Segmented,
  Tabs,
} from "../primitives";
import { AddFile, ItemForm, OutputsTab } from "../ProjectWork";
import { ShotDialog } from "../ShotDialog";
import { ShotsTab } from "../ShotsTab";
import { cardShots, FilmCard, MachinesSummary, pickEvenly } from "../StudioHome";
import type { FilmPageContext, StudioTab } from "../studio-page";
import {
  detectedShots,
  emptyFilmSnapshot,
  filmSnapshot,
  filmSummary,
  machinesSnapshot,
  STUDIO_NOW,
} from "./fixtures";
import { preview } from "./preview";

const width = vi.hoisted(() => ({ value: 0 }));
vi.mock("../../../hooks/useElementWidth", () => ({ useElementWidth: () => width.value }));
vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  // The server renderer has no portals; the dialog is drawn where it stands.
  createPortal: (children: ReactNode) => children,
}));

const noop = () => undefined;
/** What sessions ask the person; a test that needs some puts them in. */
let pending: InputRequest[] = [];
const quietActions: StudioActions = {
  request: async () => ({ ok: false, error: "" }),
  isPending: () => false,
  errorOf: () => null,
  clearError: noop,
};
const live = <T,>(data: T | null, rest: Partial<StudioRead<T>> = {}): StudioRead<T> => ({
  data,
  error: null,
  loading: false,
  refresh: async () => undefined,
  ...rest,
});
const pageOf = (
  snapshot: StudioFilmSnapshot = filmSnapshot(),
  actions: StudioActions = quietActions,
): FilmPageContext => ({
  snapshot,
  actions,
  machines: live(machinesSnapshot()),
  openSession: noop,
  openSettings: noop,
  notify: noop,
  openTab: noop,
  openSeat: noop,
  writeTo: noop,
});

/** The words a person sees or hears, without the markup. */
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");

const filmPage = (page: FilmPageContext, content: ReactElement) =>
  renderToStaticMarkup(
    <div className="fs-film-page">
      <FilmHeader page={page} onBack={noop} />
      <FilmStrip
        filmId={page.snapshot.film.id}
        shots={page.snapshot.shots}
        progress={page.snapshot.progress}
        cuts={page.snapshot.cuts}
        selectedShotId="shot-3"
        onSelect={noop}
      />
      <div className="fs-film-bar">
        <Tabs
          label="Parts"
          idBase="x"
          value="shots"
          onChange={noop}
          tabs={[
            { value: "shots", label: "Shots", count: 6 },
            { value: "crew", label: "Crew", count: 2, attention: true },
            { value: "review", label: "Review", count: 0 },
          ]}
        />
      </div>
      <div className="fs-film-body">
        <div className="fs-tabpanel fs-tabpanel-fixed">{content}</div>
      </div>
    </div>,
  );

const shotsTab = (page: FilmPageContext, selected: string | null = "shot-3") => (
  <ShotsTab page={page} selectedShotId={selected} onSelect={noop} onRender={noop} />
);

beforeEach(() => {
  vi.useFakeTimers({ now: STUDIO_NOW, toFake: ["Date"] });
  width.value = 0;
});

afterEach(() => {
  vi.useRealTimers();
  pending = [];
});

describe("projects", () => {
  beforeEach(() => vi.stubGlobal("document", { body: null, visibilityState: "visible" }));
  afterEach(() => vi.unstubAllGlobals());
  const author = {
    ...filmSnapshot().seats[0],
    handle: "author",
    runtimeLabel: "Author account",
    role: "Writer",
  };
  const snapshot = {
    ...emptyFilmSnapshot(),
    workspaceName: "Library",
    film: {
      id: "book",
      workspaceId: "workspace",
      name: "Field notes",
      folder: "drafts",
      kind: "writing" as const,
      brief: "Write one chapter.",
      paused: false,
      crewMachineIds: [],
      createdAt: 1,
      updatedAt: 2,
    },
    seats: [author],
    items: [
      {
        id: "draft",
        projectId: "book",
        code: "ch1",
        title: "Opening",
        status: "review" as const,
        ownerSeatId: author.id,
        notes: "Keep the voice consistent.",
        revision: 2,
        updatedAt: 1,
      },
    ],
    outputs: [
      {
        id: "v1",
        projectId: "book",
        itemId: "draft",
        fromSeatId: author.id,
        path: "opening.md",
        label: "First version",
        bytes: 35,
        digest: "abcdef12".repeat(8),
        state: "changes" as const,
        feedback: "Add the date.",
        createdAt: 1,
        revision: 2,
      },
    ],
  };
  function render(tab: StudioTab, at: number, history = false) {
    width.value = at;
    const { snapshot: _film, ...context } = pageOf(emptyFilmSnapshot());
    return renderToStaticMarkup(
      <FilmPage
        snapshot={
          history
            ? {
                ...snapshot,
                outputs: [
                  {
                    ...snapshot.outputs[0],
                    id: "v2",
                    label: "Second version",
                    state: "new",
                    feedback: "",
                    revision: 1,
                  },
                  { ...snapshot.outputs[0], state: "new", superseded: true },
                ],
              }
            : snapshot
        }
        context={context}
        requests={{ pending, tasks: [], respond: async () => undefined }}
        error={null}
        onRetry={noop}
        place={{ route: { page: "film", filmId: "book" }, tab, shots: {}, channelOpen: true }}
        setPlace={noop}
        intent={null}
        setIntent={noop}
        onBack={noop}
      />,
    );
  }

  it.each([
    ["shots", 680],
    ["review", 1300],
    ["channel", 1300],
    ["work", 680],
  ] as const)("keeps %s on a usable project tab at %i", (tab, at) => {
    const html = render(tab, at);
    expect(words(html)).toContain("Write one chapter.");
    expect(html).toContain('aria-valuetext="0 / 1 to-do"');
    expect(words(html)).toContain("Opening");
    expect(words(html)).toContain("Message @author");
    expect(words(html)).toContain("Author account");
    expect(words(html)).not.toMatch(
      /\bShots\b|Review cuts|film folder|New render|frames per second| fps/,
    );
  });
  it("does not let a pending file picker overwrite a newly typed path or submit an old one", () => {
    const actions = { ...quietActions, isPending: (key: string) => key.startsWith("output-pick:") };
    const page = { ...pageOf(), snapshot, actions };
    const html = renderToStaticMarkup(<AddFile page={page} initialItem="" close={noop} />);
    expect(html).toMatch(/<fieldset[^>]*disabled[^>]*>.*Project path.*<\/fieldset>.*Cancel/s);
  });

  it("keeps a removed selection visible until the user chooses a replacement", () => {
    const [item] = snapshot.items;
    const page = { ...pageOf(), snapshot: { ...snapshot, seats: [] } };
    const edit = renderToStaticMarkup(<ItemForm page={page} item={item} close={noop} />);
    expect(edit).toMatch(/<option[^>]*selected[^>]*>Agent removed/);
    expect(edit).toContain(">Unassigned</option>");
    const submit = renderToStaticMarkup(<AddFile page={page} initialItem="removed" close={noop} />);
    expect(submit).toMatch(/<option[^>]*selected[^>]*>To-do removed/);
    expect(submit).toContain(">Entire project</option>");
  });

  it("distinguishes to-dos from frame counts for screen readers", () => {
    const work = renderToStaticMarkup(
      <ProgressBar label="Work in Field notes" unit="to-do" done={1} total={2} />,
    );
    expect(work).toContain('aria-valuetext="1 / 2 to-dos"');
    const film = renderToStaticMarkup(<ProgressBar label="Shots" done={1} total={2} />);
    expect(film).toContain('aria-valuetext="1 / 2 frames"');
  });
  it("keeps earlier versions visible but out of the review count and handover actions", () => {
    const html = words(render("files", 680, true));
    expect(html).toContain("Second version For review");
    expect(html).toContain("First version Superseded");
    expect(html).toContain("Files 1");
    expect(html.match(/Message @author/g)).toHaveLength(1);
    expect(html.match(/Review file/g)).toHaveLength(1);
  });
  it("offers a player only for a sound that nobody replaced", () => {
    const [output] = snapshot.outputs;
    const tab = (path: string, superseded = false) => {
      const page = {
        ...pageOf(),
        snapshot: { ...snapshot, outputs: [{ ...output, path, superseded }] },
      };
      return renderToStaticMarkup(<OutputsTab {...page} />).includes("fs-sound-place");
    };
    expect(tab("voice.MP3")).toBe(true);
    expect(tab("voice.mp3", true)).toBe(false);
    expect(tab("voice.md")).toBe(false);
  });
  it("shows a revision and the linked reviewer in the files tab", () => {
    const text = words(render("files", 680));
    expect(text).toContain("SHA-256 abcdef12abcd");
    expect(text).toContain("Add the date.");
    expect(text).toContain("Message @author");
  });
  it("starts in a saved workspace and offers media settings only for films", () => {
    const html = renderToStaticMarkup(
      <NewFilmDialog
        projectMode
        initialFolder={{ workspaceId: "ws", workspaceName: "Library", folder: "" }}
        actions={quietActions}
        onClose={noop}
        onDone={noop}
      />,
    );
    expect(html).toContain('value="Library"');
    for (const kind of ["General", "Research", "Writing", "Film"])
      expect(words(html)).toContain(kind);
    expect(words(html)).not.toMatch(/16:9|Frame rate|Make film/);
  });
});

describe("film page", () => {
  it("says in one line what goes on", () => {
    const html = renderToStaticMarkup(<FilmHeader page={pageOf()} onBack={noop} />);
    const text = words(html);
    expect(text).toContain("Foundry");
    expect(text).toContain("24 fps · 1920 × 1080 · 0:30.00");
    expect(text).toMatch(
      /Needs you 2 .*2 working .*2 renders .*\$4\.36\/h rented · own machines \$1\.10\/h .*Pause crew/,
    );
    expect(html).toContain('role="switch"');
  });

  it("does not add a try of a part of a shot to the length", () => {
    const snapshot = filmSnapshot();
    const [first] = snapshot.shots;
    const test = {
      ...first,
      id: "try",
      code: `${first.code}-test`,
      frameEnd: first.frameStart + 9,
    };
    const page = pageOf({ ...snapshot, shots: [...snapshot.shots, test] });
    const text = words(renderToStaticMarkup(<FilmHeader page={page} onBack={noop} />));
    expect(text).toContain("1920 × 1080 · 0:30.00");
  });

  it("shows nothing about a crew or cost that is not there", () => {
    const page = { ...pageOf(emptyFilmSnapshot()), machines: live<StudioMachinesSnapshot>(null) };
    const text = words(renderToStaticMarkup(<FilmHeader page={page} onBack={noop} />));
    expect(text).not.toMatch(/working|render|Needs you|\$|Pause/);
  });

  it("shows the shots in order as equally wide cards with one tab stop", () => {
    const { shots, progress, film } = filmSnapshot();
    const html = renderToStaticMarkup(
      <FilmStrip
        filmId={film.id}
        shots={[...shots].reverse()}
        progress={progress}
        cuts={[]}
        selectedShotId="shot-3"
        onSelect={noop}
      />,
    );
    expect([...html.matchAll(/fs-strip-code[^>]*>(\w+)</g)].map((match) => match[1])).toEqual(
      shots.map((shot) => shot.code),
    );
    // The stylesheet gives every card the same width; a long shot must not ask for more.
    const cards = html.match(/<button[^>]*fs-strip-shot[^>]*>/g) ?? [];
    expect(cards).toHaveLength(shots.length);
    expect(cards.filter((card) => card.includes("style="))).toEqual([]);
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toContain('aria-label="s3, Smoke over the square, Working, 87 / 108 frames"');
  });
});

describe("a soundtrack among the shots", () => {
  const base = filmSnapshot();
  const sound = { ...base.shots[0], id: "sound", code: "soundtrack", framesDir: "" };
  const snapshot = filmSnapshot({
    shots: [sound, ...base.shots],
    cuts: [1, 2, 3].map((n) => ({
      ...base.cuts[0],
      id: `sound-${n}`,
      shotId: "sound",
      label: `Sound v00${n}`,
      path: `sound/v00${n}/review.mp4`,
      createdAt: STUDIO_NOW - 10_000 + n,
    })),
  });

  it("plays its newest version and lists them all instead of missing frames", () => {
    width.value = 1_000;
    const html = renderToStaticMarkup(shotsTab(pageOf(snapshot), "sound"));
    const detail = html.slice(html.indexOf('class="fs-shot-detail"'));
    expect(detail).toContain('<div role="group" aria-label="Sound v003">');
    expect(detail).toContain('aria-label="Versions of soundtrack"');
    expect(words(detail)).toMatch(/Versions 3 Open on Review.*v003.*v002.*v001/);
    expect(words(detail)).not.toMatch(/No folder for the frames|Missing|Render on a machine/);
    expect(html).toContain(`aria-label="soundtrack, ${sound.title}, 3 versions"`);
  });

  it("keeps the frames view for a shot that has a frames folder", () => {
    width.value = 1_000;
    const html = renderToStaticMarkup(shotsTab(pageOf(snapshot), "shot-3"));
    expect(html).toContain('aria-label="Finished frames"');
    expect(html).not.toContain("Versions of");
  });

  it("is not among the pictures on the film's card", () => {
    const codes = (shots: typeof snapshot.shots) => cardShots(shots).map((shot) => shot.code);
    expect(codes(snapshot.shots)).toEqual(codes(base.shots));
    expect(codes(snapshot.shots)).toHaveLength(5);
    expect(codes([sound])).toEqual([]);
  });
});

describe("the parts around the tabs", () => {
  const whole = (tab: StudioTab, at: number, place: Partial<StudioPlace> = {}) => {
    width.value = at;
    const { snapshot, ...context } = pageOf();
    return renderToStaticMarkup(
      <FilmPage
        snapshot={snapshot}
        context={context}
        requests={{ pending, tasks: [], respond: async () => undefined }}
        error={null}
        onRetry={noop}
        place={{
          route: { page: "film", filmId: snapshot.film.id },
          tab,
          shots: { [snapshot.film.id]: "shot-3" },
          channelOpen: true,
          ...place,
        }}
        setPlace={noop}
        intent={null}
        setIntent={noop}
        onBack={noop}
      />,
    );
  };

  it.each<StudioTab>(["crew", "shots", "work", "machines", "review"])(
    "shows what an agent asks the person on the %s tab",
    (tab) => {
      const asks = "asks for your permission";
      expect(words(whole(tab, 1200))).not.toContain(asks);
      pending = [
        {
          id: "request",
          taskId: "task-light",
          status: "pending",
          requestedAt: STUDIO_NOW,
          questions: [{ id: "approval_decision", header: "", question: "Run it?", options: [] }],
        },
      ];
      expect(words(whole(tab, 1200))).toContain(`@light ${asks}`);
    },
  );

  it("has the crew first among its tabs", () => {
    const names = [...whole("shots", 1200).matchAll(/role="tab"[^>]*>([A-Za-z-]+)/g)];
    expect(names.map(([, name]) => name)).toEqual([
      "Crew",
      "Shots",
      "To-dos",
      "Machines",
      "Files",
      "Review",
    ]);
  });

  it("says what the to-dos of a film are for before there is one", () => {
    const text = words(whole("work", 1200));
    expect(text).toContain("Work that isn’t a shot, such as the story, the music or the titles.");
    expect(text).toContain("Only you can mark one done.");
    expect(text).not.toMatch(/0 of 0|Files · 0/);
  });

  it("has the channel beside the tabs in a wide window", () => {
    const html = whole("shots", 1200);
    expect(html).toContain('<aside class="fs-channel-side" aria-label="Channel">');
    expect(html).not.toMatch(/role="tab"[^>]*>Channel/);
    expect(html).toMatch(/role="separator"[^>]*aria-label="Resize channel"/);
    expect(html).toContain("&lt;b&gt;Not&lt;/b&gt; bold.");
    preview("film-wide", html, true);
  });

  it("makes the channel a tab in a narrow one, and closes it on request in a wide one", () => {
    const narrow = whole("channel", 900);
    expect(narrow).not.toContain("<aside");
    expect(narrow).not.toContain("Resize channel");
    expect(narrow).toMatch(/aria-selected="true"[^>]*>Channel/);
    const closed = whole("channel", 1200, { channelOpen: false });
    expect(closed).toContain('aria-label="Show the channel"');
    expect(closed).toMatch(/aria-selected="true"[^>]*>Shots/);
  });

  it.each(["crew", "machines", "review"] as const)("draws the tab %s", (tab) => {
    const html = whole(tab, 900);
    expect(html).toMatch(/role="tabpanel"/);
    expect(words(html)).toContain(
      { crew: "@checker", machines: "Workshop", review: "Foundry v2" }[tab],
    );
  });
});

describe("shots", () => {
  it("puts state, agent, count, speed and gaps into a row", () => {
    const text = words(renderToStaticMarkup(shotsTab(pageOf(), null)));
    expect(text).toContain("6 shots · 339 / 720 frames · 1 approved");
    expect(text).toMatch(/s3 Smoke over the square @light 2 gaps 87 \/ 108 2\.4\/min · 9 min left/);
    expect(text).toContain("48 / 144 18/h");
  });

  it("counts the gaps that are not listed as well", () => {
    width.value = 1200;
    const snapshot = filmSnapshot();
    // Every second frame of s3 is there, so 53 gaps between the first and the last.
    const gaps = Array.from({ length: 50 }, (_, index): [number, number] => {
      const frame = 205 + index * 2;
      return [frame, frame];
    });
    snapshot.progress = snapshot.progress.map((entry) =>
      entry.shotId === "shot-3"
        ? { ...entry, done: 54, first: 204, last: 310, gaps, gapCount: 53 }
        : entry,
    );
    const html = renderToStaticMarkup(shotsTab(pageOf(snapshot)));
    const text = words(html);
    expect(text).toContain("s3 Smoke over the square @light 53 gaps 54 / 108");
    expect(text).toMatch(/and \d+ more 3 frames missing in gaps after 304/);
    expect(html).toContain("Copy missing frames up to 304");
  });

  it("opens the detail below its row in a narrow tab and beside the list in a wide one", () => {
    const narrow = filmPage(pageOf(), shotsTab(pageOf()));
    expect(narrow).toContain('data-split="false"');
    expect(narrow.indexOf("fs-shot-detail")).toBeLessThan(
      narrow.indexOf("Hands at the scale</span>"),
    );
    preview("shots-narrow", narrow, true);
    width.value = 1200;
    const wide = filmPage(pageOf(), shotsTab(pageOf()));
    expect(wide).toContain('data-split="true"');
    expect(wide.lastIndexOf("fs-shot-detail")).toBeGreaterThan(wide.indexOf("Steam and title"));
    preview("shots-wide", wide, true);
  });

  it("shows the newest frame, what is missing, notes and the renders of the shot", () => {
    width.value = 1200;
    const html = renderToStaticMarkup(shotsTab(pageOf()));
    const detail = words(html.slice(html.indexOf('class="fs-shot-detail"')));
    expect(detail).toContain("Frame 294 · 0:03.18");
    expect(detail).toMatch(/Missing 244–246 264 295–311/);
    expect(detail).toContain("2 empty files");
    expect(detail).toContain("Smoke against the light, never white.");
    expect(detail).toMatch(/s3 smoke on Workshop .*87 \/ 108.*No new frames/);
  });

  it("shows a folder that can't be read as unknown, not as empty", () => {
    const snapshot = filmSnapshot();
    const error = "The disk is not connected.";
    snapshot.progress = snapshot.progress
      .filter((entry) => entry.shotId !== "shot-4")
      .map((entry) =>
        entry.shotId === "shot-3" ? { ...entry, done: 0, newest: undefined, error } : entry,
      );
    const html = renderToStaticMarkup(shotsTab(pageOf(snapshot)));
    const text = words(html);
    expect(text).toContain("Can't read folder");
    expect(text).toContain(`The folder can't be read. ${error}`);
    expect(text).toContain("– / 108");
    expect(text).toContain("– / 144");
    expect(text).toContain("3 shots not counted");
    expect(text).not.toContain("No finished frame yet");
    expect(html).toContain('data-unknown="true"');
  });

  it("shows older counts of a folder that does not answer, and says so", () => {
    const snapshot = filmSnapshot();
    snapshot.progress = snapshot.progress.map((entry) =>
      entry.shotId === "shot-3" ? { ...entry, error: "This may be old." } : entry,
    );
    const text = words(renderToStaticMarkup(shotsTab(pageOf(snapshot))));
    expect(text).toContain("Count uncertain");
    expect(text).toContain("87 / 108");
    expect(text).not.toContain("Can't read folder");
  });

  it("says that newer frames in another file type are not counted", () => {
    const snapshot = filmSnapshot();
    const uncounted = "40 newer EXR frames in this folder are not counted.";
    snapshot.progress = snapshot.progress.map((entry) =>
      entry.shotId === "shot-3" ? { ...entry, uncounted } : entry,
    );
    const html = renderToStaticMarkup(shotsTab(pageOf(snapshot)));
    expect(words(html)).toContain("Count uncertain");
    expect(words(html)).toContain("87 / 108");
    expect(html).toContain(uncounted);
  });

  it("lets Tab reach one row of the list and the arrow keys the others", () => {
    const html = renderToStaticMarkup(shotsTab(pageOf()));
    const rows = html.match(/<button[^>]*class="fs-shot-open"[^>]*>/g) ?? [];
    expect(rows).toHaveLength(6);
    expect(rows.filter((row) => row.includes('tabindex="0"'))).toHaveLength(1);
  });

  it("keeps a failed change beside its row", () => {
    const actions: StudioActions = {
      ...quietActions,
      errorOf: (key) => (key === "shot-status:shot-1" ? "The film is archived." : null),
    };
    const html = renderToStaticMarkup(shotsTab(pageOf(filmSnapshot(), actions), null));
    expect(html).toMatch(/role="alert"[\s\S]*The state was not changed\. The film is archived\./);
  });

  it("offers a way on without shots", () => {
    const html = renderToStaticMarkup(shotsTab(pageOf(emptyFilmSnapshot()), null));
    expect(words(html)).toMatch(/No shots yet .*Find shots in the folder .*Add a shot/);
    preview(
      "shots-empty",
      filmPage(pageOf(emptyFilmSnapshot()), shotsTab(pageOf(emptyFilmSnapshot()), null)),
      true,
    );
  });

  it("shows text of agents and files as text", () => {
    const snapshot = filmSnapshot();
    snapshot.shots[2] = { ...snapshot.shots[2], title: "<img src=x onerror=alert(1)>" };
    expect(renderToStaticMarkup(shotsTab(pageOf(snapshot)))).not.toContain("<img src=x");
  });
});

describe("home", () => {
  it("draws a film with its count, people and price", () => {
    const html = renderToStaticMarkup(
      <ul className="fs-films">
        <FilmCard film={filmSummary()} hourlyUsd={4.36} onOpen={noop} />
        <FilmCard
          film={filmSummary({ id: "b", name: "Tidepool", workingSeats: 0, needsYou: 0 })}
          hourlyUsd={null}
          onOpen={noop}
        />
        <FilmCard
          film={filmSummary({
            id: "c",
            name: "New",
            framesTotal: 0,
            framesDone: 0,
            seatCount: 0,
            workingSeats: 0,
            needsYou: 0,
          })}
          hourlyUsd={null}
          onOpen={noop}
        />
      </ul>,
    );
    const text = words(html);
    expect(text).toMatch(/Foundry Needs you 2 339 \/ 720 frames 47% 2 agents working \$4\.36\/h/);
    expect(text).toMatch(/Tidepool 339 \/ 720 frames 47% 4 agents, none working/);
    expect(text).toMatch(/New No shots yet No agents yet/);
    expect(html).toContain('aria-label="Open Foundry"');
    preview(
      "home",
      `<div class="fs-page">${html}${renderToStaticMarkup(<MachinesSummary machines={live(machinesSnapshot())} onOpen={noop} />)}</div>`,
    );
  });

  it("says on the card that shots could not be counted, as the film's page does", () => {
    const card = (change: Parameters<typeof filmSummary>[0]) =>
      words(
        renderToStaticMarkup(
          <FilmCard film={filmSummary(change)} hourlyUsd={null} onOpen={noop} />,
        ),
      );
    expect(card({ uncountedShots: 2 })).toMatch(/339 \/ 720 frames .*2 shots not counted/);
    // Nothing was counted, so there is no number that would be true.
    const none = card({ framesDone: 0, uncountedShots: 6 });
    expect(none).toContain("6 shots not counted");
    expect(none).not.toMatch(/\b0 \/ 720|\b0%/);
  });

  it("picks pictures from the whole film", () => {
    expect(pickEvenly([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(pickEvenly([1, 2, 3, 4, 5, 6, 7, 8, 9], 5)).toEqual([1, 3, 5, 7, 9]);
  });

  it("tells loading, failing and having no machines apart", () => {
    const summary = (machines: Parameters<typeof MachinesSummary>[0]["machines"]) =>
      words(renderToStaticMarkup(<MachinesSummary machines={machines} onOpen={noop} />));
    expect(summary(live<StudioMachinesSnapshot>(null, { loading: true }))).toContain(
      "Loading machines…",
    );
    expect(summary(live<StudioMachinesSnapshot>(null, { error: "No answer." }))).toMatch(
      /No answer\. .*Try again/,
    );
    expect(summary(live(machinesSnapshot({ machines: [], rentals: [] })))).toContain("None yet.");
    expect(summary(live(machinesSnapshot()))).toMatch(
      /Machines 3 .*Renders running 2 .*Rented now \$4\.36\/h .*Own machines \$1\.10\/h .*\$34\.45/,
    );
    const { machines } = machinesSnapshot();
    const own = machinesSnapshot({ machines: machines.filter((machine) => machine.rentalId) });
    expect(summary(live(own))).toMatch(/Cost now \$4\.36\/h Today/);
  });
});

describe("dialogs", () => {
  beforeEach(() => {
    vi.stubGlobal("document", { body: null, visibilityState: "visible" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for the folder first", () => {
    const html = renderToStaticMarkup(
      <NewFilmDialog actions={quietActions} onClose={noop} onDone={noop} />,
    );
    expect(html).toContain('role="dialog"');
    expect(words(html)).toMatch(
      /New film .*No folder chosen .*Choose folder .*Name .*16:9 .*Make film/,
    );
    preview("dialog-new-film", html);
  });

  it("fills in the film it edits and does not offer another folder", () => {
    const html = renderToStaticMarkup(
      <NewFilmDialog
        film={{ ...filmSnapshot().film, width: 1000, height: 1000, workspaceName: "Films" }}
        actions={quietActions}
        onClose={noop}
        onDone={noop}
      />,
    );
    expect(html).toContain('value="Foundry"');
    expect(html).toMatch(/aria-checked="true"[^>]*>Own size/);
    expect(words(html)).not.toContain("Choose folder");
  });

  it.each([true, false])("guards a footer Close only for dirty text (%s)", (dirty) => {
    const onClose = vi.fn();
    const footer = vi.fn((requestClose: () => void) => (
      <Button onClick={requestClose}>Close</Button>
    ));
    renderToStaticMarkup(
      <Dialog title="Review" dirty={dirty} onClose={onClose} footer={footer}>
        <textarea defaultValue="Keep this" />
      </Dialog>,
    );
    footer.mock.calls[0][0]();
    expect(onClose).toHaveBeenCalledTimes(dirty ? 0 : 1);
  });

  it("locks editing during a shot save without disabling the whole dialog", () => {
    const { film, shots } = filmSnapshot();
    const actions = { ...quietActions, isPending: () => true };
    const html = renderToStaticMarkup(
      <ShotDialog film={film} shots={shots} actions={actions} onClose={noop} onSaved={noop} />,
    );
    expect(html).toMatch(/<fieldset[^>]*disabled[^>]*>.*<input.*<\/fieldset>.*Cancel/s);
  });

  it("starts a new shot after the last one", () => {
    const { film, shots } = filmSnapshot();
    const html = renderToStaticMarkup(
      <ShotDialog film={film} shots={shots} actions={quietActions} onClose={noop} onSaved={noop} />,
    );
    expect(html).toContain('value="s7"');
    expect(html).toContain('value="720"');
    expect(html).toContain('value="815"');
    expect(words(html)).toContain("96 frames, 0:04.00 at 24 fps");
    preview("dialog-shot", html);
  });

  it("lists found folders with check marks, and those in the film as fixed", () => {
    const html = renderToStaticMarkup(
      <FoundShots
        state={{
          found: detectedShots(),
          error: null,
          chosen: new Set(["kareler4/s2"]),
          toggle: noop,
          retry: noop,
        }}
        shots={[{ code: "s1", framesDir: "kareler2/s1" }]}
      />,
    );
    expect(html.match(/checked=""/g)).toHaveLength(2);
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(words(html)).toContain("s10 81 frames (720–800) kareler2/s10 Newest yesterday");
  });
});

describe("primitives", () => {
  it("keeps a pending button in the tab order", () => {
    const html = renderToStaticMarkup(<Button pending>Rent for $4.36 an hour</Button>);
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled=/);
  });

  it("has one tab stop per group", () => {
    const html = renderToStaticMarkup(
      <Segmented
        label="Size"
        value="b"
        onChange={noop}
        options={[
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ]}
      />,
    );
    expect(html.match(/tabindex="0"/g)).toHaveLength(1);
  });

  it("announces errors, and headings of empty places", () => {
    expect(renderToStaticMarkup(<InlineError>Gone</InlineError>)).toContain('role="alert"');
    expect(renderToStaticMarkup(<EmptyState title="Nothing" />)).toContain("<h3>Nothing</h3>");
  });
});
