import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptyFilmSnapshot,
  fakeStudioApi,
  filmSnapshot,
} from "../../components/film-studio/__tests__/fixtures";
import { FramePictureLoader, type FrameAnswer } from "../../components/film-studio/FramePicture";
import {
  createStudioRequests,
  keepUnchanged,
  LiveReader,
  RecentShots,
  studioApi,
  STUDIO_UNAVAILABLE,
  studioRequest,
} from "../film-studio-store";

function useApi(api: unknown, extra: object = {}): void {
  vi.stubGlobal("window", { electronAPI: { studio: api }, ...extra });
}

const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("studioRequest", () => {
  it("is not there in the web build, even when a stub is", async () => {
    useApi(fakeStudioApi().api, { coworkBrowserHost: true });
    expect(studioApi()).toBeNull();
    await expect(studioRequest("machines.get", {})).rejects.toThrow(STUDIO_UNAVAILABLE);
  });

  it("gives the reason without the prefix of the channel", async () => {
    useApi({
      onChanged: () => () => undefined,
      request: () =>
        Promise.reject(
          new Error("Error invoking remote method 'studio:request': Error: The folder is gone."),
        ),
    });
    await expect(studioRequest("films.get", { filmId: "x" })).rejects.toThrow(
      /^The folder is gone\.$/,
    );
  });
});

describe("LiveReader", () => {
  const readerOf = (read: () => Promise<unknown>) =>
    new LiveReader(read, (change) => change.scope === "film");

  it("listens before it reads, and reads again once for many changes", async () => {
    const studio = fakeStudioApi();
    useApi(studio.api);
    const read = vi.fn(async () => {
      expect(studio.listenerCount()).toBe(1);
      return { n: read.mock.calls.length };
    });
    const reader = readerOf(read);
    const stop = reader.subscribe(() => undefined);
    await settle();
    expect(reader.getSnapshot()).toMatchObject({ data: { n: 1 }, loading: false, error: null });

    await vi.advanceTimersByTimeAsync(5_000);
    for (let index = 0; index < 20; index += 1) studio.change({ scope: "film" });
    studio.change({ scope: "machines" });
    await vi.advanceTimersByTimeAsync(149);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(2);

    stop();
    expect(studio.listenerCount()).toBe(0);
  });

  it("reads at most once a second while changes never stop", async () => {
    const studio = fakeStudioApi();
    useApi(studio.api);
    const read = vi.fn(async () => 1);
    readerOf(read).subscribe(() => undefined);
    await settle();
    for (let passed = 0; passed < 5_000; passed += 50) {
      studio.change({ scope: "film" });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(read.mock.calls.length).toBeGreaterThanOrEqual(5);
    expect(read.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it("keeps the old answer beside an error and recovers", async () => {
    useApi(fakeStudioApi().api);
    let fail = false;
    const reader = readerOf(async () => {
      if (fail) throw new Error("The database is busy.");
      return filmSnapshot();
    });
    reader.subscribe(() => undefined);
    await settle();
    const before = reader.getSnapshot().data;
    fail = true;
    await reader.refresh();
    expect(reader.getSnapshot()).toMatchObject({ error: "The database is busy.", loading: false });
    expect(reader.getSnapshot().data).toBe(before);
    fail = false;
    await reader.refresh();
    expect(reader.getSnapshot().error).toBeNull();
    expect(reader.getSnapshot().data).toBe(before);
  });

  it("answers a refresh during a read with a newer read", async () => {
    useApi(fakeStudioApi().api);
    let count = 0;
    const reader = readerOf(async () => {
      count += 1;
      await new Promise((resolve) => setTimeout(resolve, 100));
      return count;
    });
    reader.subscribe(() => undefined);
    const refreshed = reader.refresh();
    await vi.advanceTimersByTimeAsync(200);
    await refreshed;
    expect(reader.getSnapshot().data).toBe(2);
  });

  it("does not read for a hidden window and catches up when it is shown", async () => {
    const studio = fakeStudioApi();
    useApi(studio.api);
    const events = new EventTarget();
    const page = {
      visibilityState: "visible",
      addEventListener: events.addEventListener.bind(events),
      removeEventListener: events.removeEventListener.bind(events),
    };
    vi.stubGlobal("document", page);
    const read = vi.fn(async () => 1);
    readerOf(read).subscribe(() => undefined);
    await settle();
    page.visibilityState = "hidden";
    studio.change({ scope: "film" });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(read).toHaveBeenCalledTimes(1);
    page.visibilityState = "visible";
    events.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(150);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("says why nothing comes when the preload has no Studio", () => {
    useApi(undefined);
    const reader = readerOf(async () => 1);
    reader.subscribe(() => undefined);
    expect(reader.getSnapshot()).toMatchObject({ error: STUDIO_UNAVAILABLE, loading: false });
  });

  it("keeps the identity of the parts that did not change", () => {
    const before = filmSnapshot();
    expect(keepUnchanged(before, filmSnapshot())).toBe(before);
    const after = keepUnchanged(before, { ...filmSnapshot(), messages: [] });
    expect(after).not.toBe(before);
    expect(after.shots).toBe(before.shots);
    expect(after.messages).toEqual([]);
    expect(keepUnchanged(null, emptyFilmSnapshot()).shots).toEqual([]);
  });
});

describe("FramePictureLoader", () => {
  const request = (frame: number) => ({ filmId: "f", shotId: "s", frame, width: 320 });

  it("asks for few at once, once each, and skips what nobody waits for", async () => {
    const open: Array<{ frame: number; done: (answer: FrameAnswer) => void }> = [];
    const loader = new FramePictureLoader(
      ({ frame }) => new Promise((done) => open.push({ frame, done })),
      2,
    );
    const loads = [1, 2, 3, 4].map((frame) => loader.load(request(frame)));
    loader.load(request(1));
    expect(open.map((entry) => entry.frame)).toEqual([1, 2]);
    loads[2].release();
    open[0].done({ dataUrl: "data:1" });
    await settle();
    expect(open.map((entry) => entry.frame)).toEqual([1, 2, 4]);
    await expect(loads[0].promise).resolves.toEqual({ dataUrl: "data:1" });
    await expect(loads[2].promise).resolves.toBeNull();
    expect(loader.peek(request(1))).toBe("data:1");
  });

  it("keeps pictures up to its limit, and asks again after a problem", async () => {
    const fetched = vi.fn(async ({ frame }: { frame: number }): Promise<FrameAnswer> =>
      frame === 9 ? { problem: "Install ffmpeg." } : { dataUrl: "x".repeat(40) },
    );
    const loader = new FramePictureLoader(fetched, 1, 100);
    for (const frame of [1, 2, 3, 9, 9]) await loader.load(request(frame)).promise;
    expect(loader.peek(request(1))).toBeNull();
    expect(loader.peek(request(3))).not.toBeNull();
    expect(fetched).toHaveBeenCalledTimes(5);
  });
});

describe("what stays the same", () => {
  it("keeps the identity of every entry that did not change", () => {
    const before = filmSnapshot();
    const next = structuredClone(before);
    next.shots[1].notes = "Another text.";
    const kept = keepUnchanged(before, next);
    expect(kept).not.toBe(before);
    expect(kept.messages).toBe(before.messages);
    expect(kept.shots[0]).toBe(before.shots[0]);
    expect(kept.shots[1]).not.toBe(before.shots[1]);
    expect(keepUnchanged(before, structuredClone(before))).toBe(before);
    // One more at the front moves the others, but does not change them.
    const list = [{ id: "a", n: 1 }];
    expect(
      keepUnchanged(list, [
        { id: "b", n: 2 },
        { id: "a", n: 1 },
      ])[1],
    ).toBe(list[0]);
  });
});

describe("shots that were just saved", () => {
  it("stand until a read that began after them", () => {
    const film = filmSnapshot();
    const recent = new RecentShots();
    const early = recent.startRead();
    const saved = { ...film.shots[0], notes: "New.", updatedAt: film.shots[0].updatedAt + 1 };
    recent.keep([saved]);
    expect(early(film).shots[0].notes).toBe("New.");
    const late = recent.startRead();
    expect(late(film).shots[0].notes).toBe(film.shots[0].notes);
  });

  it("are there at once when they are new, and not after they were removed", () => {
    const film = filmSnapshot();
    const recent = new RecentShots();
    recent.keep([{ ...film.shots[0], id: "new", position: 9 }]);
    expect(recent.apply(film).shots.at(-1)?.id).toBe("new");
    recent.forget("new");
    expect(recent.apply(film).shots).toHaveLength(film.shots.length);
  });

  it("do not hide a newer change by an agent", () => {
    const film = filmSnapshot();
    const recent = new RecentShots();
    recent.keep([{ ...film.shots[0], notes: "Mine.", updatedAt: film.shots[0].updatedAt - 1 }]);
    expect(recent.apply(film).shots[0].notes).toBe(film.shots[0].notes);
  });

  it("show a new order at once and take it back when it was refused", () => {
    const film = filmSnapshot();
    const recent = new RecentShots();
    const ids = film.shots.map((shot) => shot.id).reverse();
    const first = () => [...recent.apply(film).shots].sort((a, b) => a.position - b.position)[0].id;
    recent.choose(ids);
    expect(first()).toBe(ids[0]);
    recent.settle(ids, false);
    expect(first()).toBe(ids.at(-1));
  });
});

describe("requests of a component", () => {
  it("sends a double click once and says so when another change was not made", async () => {
    const answers: Array<() => void> = [];
    const asked = vi.fn(
      () => new Promise((resolve) => answers.push(() => resolve({ id: "film-1" }))),
    );
    useApi({ onChanged: () => () => undefined, request: asked });
    const states = new Map<string, unknown>();
    const { request } = createStudioRequests((key, state) => states.set(key, state));
    const one = request("k", "films.archive", { filmId: "x", archived: true });
    const same = request("k", "films.archive", { filmId: "x", archived: true });
    const other = await request("k", "films.archive", { filmId: "x", archived: false });
    expect(asked).toHaveBeenCalledTimes(1);
    expect(other).toMatchObject({ ok: false });
    answers[0]();
    expect(await one).toMatchObject({ ok: true });
    expect(await same).toEqual(await one);
    expect(states.get("k")).toMatchObject({ pending: false });
  });
});
