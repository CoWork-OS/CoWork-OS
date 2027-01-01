/** Review: frames and keys of the player, the list of cuts, and notes. */
import { useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatFrameTime,
  type StudioCut,
  type StudioFilmSnapshot,
} from "../../../../shared/studio";
import type { StudioActions } from "../../../state/film-studio-store";
import {
  clampFrame,
  FrameClock,
  frameAt,
  frameTime,
  frameTotal,
  repeats,
  resolvePlayerKey,
  shuttle,
} from "../cut-playback";
import {
  firstAddressees,
  keepDraft,
  NoteList,
  noteRecipients,
  sendLabel,
  sentTo,
} from "../NoteList";
import { decisionOn, isReplaced, waitsForDecision } from "../format";
import { firstCut, keepCut, ReviewTab } from "../ReviewTab";
import { useCutVersion, watchFrames } from "../use-cut-player";
import type { FilmPageContext } from "../studio-page";
import { emptyFilmSnapshot, filmSnapshot, STUDIO_NOW } from "./fixtures";
import { preview } from "./preview";

const noop = () => undefined;
const quietActions: StudioActions = {
  request: async () => ({ ok: false, error: "" }),
  isPending: () => false,
  errorOf: () => null,
  clearError: noop,
};
const pageOf = (snapshot: StudioFilmSnapshot): FilmPageContext => ({
  snapshot,
  actions: quietActions,
  machines: { data: null, error: null, loading: false, refresh: async () => undefined },
  openSession: noop,
  openSettings: noop,
  notify: noop,
  openTab: noop,
  openSeat: noop,
  writeTo: noop,
});
const words = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ");
const review = (snapshot = filmSnapshot()) =>
  renderToStaticMarkup(<ReviewTab {...pageOf(snapshot)} />);

beforeEach(() => {
  vi.useFakeTimers({ now: STUDIO_NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("frames", () => {
  it.each([23.976, 24, 25, 29.97, 30, 60])(
    "looks into the middle of each frame at %s fps",
    (fps) => {
      for (const frame of [0, 1, 295, 296, 14_399]) {
        const time = frameTime(frame, fps);
        expect(Math.floor(time * fps)).toBe(frame);
        expect(frameAt(frame / fps, fps)).toBe(frame);
      }
    },
  );

  it("counts frames and stays inside them", () => {
    expect(frameTotal(17.0833, 24)).toBe(410);
    expect(clampFrame(-3, 410)).toBe(0);
    expect(clampFrame(999, 410)).toBe(409);
    expect(clampFrame(12, null)).toBe(0);
    expect(formatFrameTime(296, 24)).toBe("0:12.08");
  });

  it("tells listeners only about a new frame", () => {
    const clock = new FrameClock();
    const listener = vi.fn();
    const stop = clock.subscribe(listener);
    clock.set(4);
    clock.set(4);
    stop();
    clock.set(5);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("the frame while it plays", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("is that of each picture as it is drawn", () => {
    const video = {
      videoWidth: 1920,
      requestVideoFrameCallback: vi.fn(() => 7),
      cancelVideoFrameCallback: vi.fn(),
    };
    const frames: number[] = [];
    const stop = watchFrames(video as never, 24, (frame) => frames.push(frame));
    const draw = (mediaTime: number) =>
      (video.requestVideoFrameCallback.mock.lastCall as unknown as [Function])[0](0, { mediaTime });
    draw(0);
    draw(0.5);
    expect(frames).toEqual([0, 12]);
    stop();
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(7);
  });

  it("follows the sound of a cut without a picture", () => {
    const refresh = vi.fn((_tick: () => void) => 9);
    const cancel = vi.fn();
    vi.stubGlobal("requestAnimationFrame", refresh);
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const video = {
      videoWidth: 0,
      readyState: 4,
      currentTime: 0,
      requestVideoFrameCallback: vi.fn(),
    };
    const frames: number[] = [];
    const stop = watchFrames(video as never, 24, (frame) => frames.push(frame));
    for (const time of [0, 0.02, 0.5, 1.99]) {
      video.currentTime = time;
      refresh.mock.lastCall![0]();
    }
    // Its file opens again: the place it was at stays until there is sound.
    Object.assign(video, { readyState: 0, currentTime: 0 });
    refresh.mock.lastCall![0]();
    expect(frames).toEqual([0, 0, 12, 47]);
    expect(video.requestVideoFrameCallback).not.toHaveBeenCalled();
    stop();
    expect(cancel).toHaveBeenCalledWith(9);
  });
});

describe("keys", () => {
  const press = (key: string, place = "other", rest = {}) =>
    resolvePlayerKey(
      { key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...rest },
      place as Parameters<typeof resolvePlayerKey>[1],
    );

  it("steps, shuttles and plays", () => {
    expect(press("ArrowLeft")).toEqual({ kind: "step", frames: -1 });
    expect(press("ArrowRight", "other", { shiftKey: true })).toEqual({
      kind: "seconds",
      seconds: 1,
    });
    expect(press("J")).toEqual({ kind: "backward" });
    expect(press("k")).toEqual({ kind: "pause" });
    expect(press(" ")).toEqual({ kind: "toggle" });
    expect(press("x")).toBeNull();
  });

  it("leaves writing, buttons, menus and shortcuts of the app alone", () => {
    expect(press("j", "text")).toBeNull();
    expect(press(" ", "button")).toBeNull();
    expect(press("ArrowRight", "button")).toEqual({ kind: "step", frames: 1 });
    expect(press("ArrowRight", "menu")).toBeNull();
    expect(press("f", "other", { metaKey: true })).toBeNull();
  });

  it("repeats only steps while a key is held down", () => {
    const held = ["ArrowLeft", "l", " ", "f", "m", "n"].map((key) => press(key));
    expect(held.map((command) => command && repeats(command))).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("doubles the speed up to 4 and turns round at 1", () => {
    expect([0, 1, 2, 4, -4].map((speed) => shuttle(speed, 1))).toEqual([1, 2, 4, 4, 1]);
    expect([0, -1, -4, 2].map((speed) => shuttle(speed, -1))).toEqual([-1, -2, -4, -1]);
  });
});

describe("review tab", () => {
  it("opens the newest cut that waits, with its notes", () => {
    const html = review();
    const text = words(html);
    expect(html).toMatch(/aria-current="true"[^>]*aria-label="Foundry v2/);
    expect(text).toMatch(/Needs changes .*Approve/);
    expect(text).toContain("Note at 0:00.00 (frame 0)");
    expect(text).toContain("0:12.08");
    expect(text).toMatch(/Send 1 note to @\w+/);
    expect(html).toContain('aria-label="Play (Space)"');
    preview("review", html);
  });

  it("remembers the cut, else takes the newest", () => {
    const { cuts } = filmSnapshot();
    expect(firstCut(cuts, "cut-1")?.id).toBe("cut-1");
    expect(firstCut(cuts, "gone")?.id).toBe("cut-2");
    expect(firstCut([])).toBeUndefined();
  });

  it("stays on the cut in view until the person chooses another", () => {
    const { cuts } = filmSnapshot();
    const [second, first] = cuts;
    const shown = keepCut([first], {});
    expect(shown.shown).toBe("cut-1");
    // An agent hands in a newer one, and the shown one is decided.
    expect(keepCut(cuts, shown)).toBe(shown);
    const decided = keepCut(cuts, {});
    expect(decided.shown).toBe("cut-2");
    expect(keepCut([{ ...second, state: "approved" }, first], decided)).toBe(decided);
    // Removed: the next one, and that one stays as well.
    expect(keepCut([first], decided).shown).toBe("cut-1");
    // One the person added comes on screen once it is in the list.
    const added = { shown: "cut-1", wanted: "cut-2" };
    expect(keepCut([first], added)).toBe(added);
    expect(keepCut(cuts, added)).toEqual({ shown: "cut-2" });
    expect(keepCut([], {}).shown).toBeUndefined();
  });

  it("keeps a begun note with its frame and sends it with the others", () => {
    keepDraft("cut-2", { body: "Too dark", frame: 120 });
    const html = review();
    keepDraft("cut-2", { body: "", frame: 0 });
    expect(html).toContain(">Too dark</textarea>");
    expect(words(html)).toContain("Note at 0:05.00 (frame 120)");
    expect(words(html)).toMatch(/Send 2 notes to @\w+ The note you are writing is added first\./);
    expect(review()).not.toContain("Too dark");
  });

  it("offers ways to start and says when a file is gone", () => {
    expect(words(review(emptyFilmSnapshot()))).toMatch(
      /Nothing to review yet .*Add a video or picture… .*Find videos in the folder…/,
    );
    const snapshot = filmSnapshot();
    snapshot.cuts = snapshot.cuts.map((cut) => ({ ...cut, missing: true }));
    const text = words(review(snapshot));
    expect(text).toContain("File is gone");
    expect(text).toContain("The file is not there any more.");
    expect(review(snapshot)).not.toContain('aria-label="Play (Space)"');
  });

  it("does not show a decision for a file that was replaced since", () => {
    const snapshot = filmSnapshot();
    const [other, cut] = snapshot.cuts;
    const approved = { ...cut, fileVersion: "5-1" };
    snapshot.cuts = [approved];
    expect(review(snapshot)).toMatch(/aria-pressed="true"[^>]*>.*Approved/);
    snapshot.cuts = [{ ...approved, fileVersion: "7-2", changed: true }];
    const html = review(snapshot);
    expect(html).not.toMatch(/aria-pressed="true"/);
    expect(html).not.toMatch(/>Approved</);
    expect(html).toContain("“Approved” was your answer to an earlier version of this file");
    expect(words(html)).toMatch(/File changed .*Needs changes .*Approve/);
    // It waits for a decision again.
    expect(firstCut([{ ...other, state: "changes" }, ...snapshot.cuts])?.id).toBe(cut.id);
    expect(decisionOn(snapshot.cuts[0])).toBe("new");
  });

  it("asks for another look before counting a legacy decision with an unverified version", () => {
    const snapshot = filmSnapshot();
    snapshot.cuts = [{ ...snapshot.cuts[1], versionUnverified: true }];
    const html = review(snapshot);
    expect(words(html)).toContain("Review again");
    expect(html).not.toMatch(/aria-pressed="true"/);
    expect(waitsForDecision(snapshot.cuts[0], snapshot.cuts)).toBe(true);
    expect(decisionOn(snapshot.cuts[0])).toBe("new");
  });

  it("asks once about a file that was handed in again after a decision", () => {
    const snapshot = filmSnapshot();
    const [cut] = snapshot.cuts;
    const older = { ...cut, id: "older", state: "changes", changed: true } as const;
    const newer = { ...cut, id: "newer", createdAt: cut.createdAt + 1 };
    snapshot.cuts = [older, newer];
    expect(snapshot.cuts.filter((entry) => waitsForDecision(entry, snapshot.cuts))).toEqual([
      newer,
    ]);
    expect(firstCut(snapshot.cuts)?.id).toBe("newer");
    expect(words(review(snapshot))).toMatch(/Replaced/);
    // With the newer one decided, or without it, the state of the older one follows.
    const decided = [older, { ...newer, state: "approved" as const }];
    expect(decided.some((entry) => waitsForDecision(entry, decided))).toBe(false);
    expect(waitsForDecision(older, [older])).toBe(true);
    // Notes alone are no decision, but the newer entry shows the same file.
    const noted = { ...older, state: "new" as const, changed: undefined };
    expect([noted, newer].filter((entry) => waitsForDecision(entry, [noted, newer]))).toEqual([
      newer,
    ]);
    // A decision that still counts for the file stays visible.
    expect(isReplaced({ ...noted, state: "approved" }, [noted, newer])).toBe(false);
  });

  it("asks for no decision about a file that is gone or was not found yet", () => {
    const snapshot = filmSnapshot();
    const [cut] = snapshot.cuts;
    const locked = (change: Partial<StudioCut>) => {
      snapshot.cuts = [{ ...cut, ...change }];
      const [head] = /<header class="fs-cut-head">.*?<\/header>/s.exec(review(snapshot)) ?? [""];
      const buttons = head.match(/<button[^>]*aria-pressed[^>]*>/g) ?? [];
      return buttons.map((button) => button.includes("disabled"));
    };
    expect(locked({})).toEqual([false, false]);
    expect(locked({ fileVersion: undefined })).toEqual([true, true]);
    expect(locked({ fileVersion: undefined, missing: true })).toEqual([true, true]);
    // Taking one back needs no file.
    expect(locked({ fileVersion: undefined, missing: true, state: "changes" })).toEqual([
      false,
      true,
    ]);
  });

  it("says when a cut was replaced in view, but not when its file is only heard of late", () => {
    const cut = { ...filmSnapshot().cuts[0], fileVersion: undefined };
    const versions = (...seen: Array<Partial<StudioCut>>) => {
      let next = seen.map((change) => ({ ...cut, ...change }));
      const found: number[] = [];
      // Each pass of a component that sets its own state while it renders is the next news.
      const Probe = () => {
        const [step, setStep] = useState(0);
        const version = useCutVersion(next[step]);
        found[step] = version;
        if (step < next.length - 1) setStep(step + 1);
        return null;
      };
      renderToStaticMarkup(<Probe />);
      next = [];
      return found;
    };
    expect(versions({}, { fileVersion: "5-1" }, {}, { fileVersion: "5-1" })).toEqual([0, 0, 0, 0]);
    expect(versions({ fileVersion: "5-1" }, {}, { fileVersion: "7-2" })).toEqual([0, 0, 1]);
    expect(versions({}, { createdAt: 9 }, { createdAt: 9, fileVersion: "5-1" })).toEqual([0, 1, 1]);
  });

  it("shows notes as text", () => {
    const snapshot = filmSnapshot();
    snapshot.notes = snapshot.notes.map((note) => ({ ...note, body: "<img src=x>" }));
    expect(review(snapshot)).not.toContain("<img src=x>");
  });
});

it("does not narrow a cut review to the remaining recipient when one leaves", () => {
  const [reviewer] = filmSnapshot().seats;
  const picked = [reviewer.id, "former"];
  expect(noteRecipients([reviewer], picked)).toBeNull();
  expect(noteRecipients([reviewer], [reviewer.id])).toEqual([reviewer]);
  expect(noteRecipients([reviewer], [])).toEqual([]);
});

describe("notes", () => {
  it("goes to who made the cut, else to who draws the shot", () => {
    const snapshot = filmSnapshot();
    const [first] = snapshot.seats;
    const shots = [{ ...snapshot.shots[0], id: "s", ownerSeatId: first.id }];
    const film = { seats: snapshot.seats, shots };
    expect(firstAddressees(film, { fromSeatId: "seat-opus", shotId: "s" })).toEqual(["seat-opus"]);
    expect(firstAddressees(film, { fromSeatId: "left", shotId: "s" })).toEqual([first.id]);
    expect(firstAddressees(film, { fromSeatId: null, shotId: null })).toEqual([]);
  });

  it("says on the button what is sent to whom", () => {
    const [note] = filmSnapshot().notes;
    const open = [1, 2, 3].map((id) => ({ ...note, id: String(id), messageId: undefined }));
    expect(sendLabel(open, ["light"])).toBe("Send 3 notes to @light");
    expect(sendLabel([{ ...note, messageId: "m" }], ["a", "b"])).toBe(
      "Send 1 note again to @a and @b",
    );
    expect(sendLabel(open, ["a", "b", "c"])).toBe("Send 3 notes to 3 agents");
  });

  it("offers sending again only beside what was sent", () => {
    const snapshot = filmSnapshot();
    const [message] = snapshot.messages;
    snapshot.messages = [{ ...message, id: "m", toSeatIds: ["seat-opus"] }];
    const [note] = snapshot.notes;
    expect(sentTo([note], snapshot)).toBeNull();
    expect(sentTo([{ ...note, messageId: "m" }], snapshot)).toBe("@opus");
    expect(sentTo([{ ...note, messageId: "older" }], snapshot)).toBe("the crew");
    expect(sentTo([{ ...note, messageId: "m" }, note], snapshot)).toBeNull();
    snapshot.notes = [{ ...note, messageId: "m" }];
    expect(words(review(snapshot))).toMatch(/Sent to @opus Send again to @opus/);
  });

  it("has no times for a still and no sending without a crew", () => {
    const snapshot = { ...filmSnapshot(), seats: [] };
    const html = renderToStaticMarkup(
      <NoteList
        snapshot={snapshot}
        cut={snapshot.cuts[0]}
        notes={snapshot.notes}
        clock={new FrameClock()}
        still
        actions={quietActions}
        onShow={noop}
        onWrite={noop}
      />,
    );
    expect(words(html)).not.toContain("0:12.08");
    expect(words(html)).toContain("There is no crew yet.");
  });
});
