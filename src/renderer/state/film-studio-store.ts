/**
 * The window's side of the Studio: one typed request function, live reads and actions.
 *
 *   studioRequest(method, input)   one typed request; throws an Error with words for the person
 *   useStudioProjects(archived)       the list of films
 *   useStudioProject(filmId)          everything about one film
 *   useStudioMachines(active)      machines, rentals, clouds, alerts and jobs of all films
 *   useStudioTurns(filmId, seatId) turns of an agent on a server
 *   useStudioUpdates(filmId)       what the agents wrote and did in their own sessions
 *   useStudioWatch(filmId, machines) tells the main process which page is open
 *   useStudioActions()             requests that change something, each with its own pending/error
 *   useStudioNow(everyMs)          a shared clock for relative times
 *
 * Live reads subscribe to `studio:changed` first and then read, so no change falls between the
 * two. A change starts a new read after 150 ms and at most once a second. The old data stays
 * while reading and after a failure; the error stands beside it. Parts of an answer that did not
 * change, down to one shot or one message, keep their identity, so memoized components and effects
 * do not run again for nothing. A shot that was just saved is shown as it was saved, also while
 * the next read is still on its way (`RecentShots`).
 */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type {
  StudioAPI,
  StudioChange,
  StudioFilmSnapshot,
  StudioProjectSummary,
  StudioProjectSnapshot,
  StudioProject,
  StudioMachinesSnapshot,
  StudioMethodName,
  StudioMethods,
  StudioShot,
  StudioTurn,
  StudioUpdate,
} from "../../shared/studio";
import { isBrowserHost } from "../host/browser-capabilities";
import { usePageVisible } from "../hooks/usePageVisible";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { SIDEBAR_PROJECTS_EVENT } from "../utils/sidebar-shown-projects";

export const STUDIO_UNAVAILABLE = "The Studio works in the CoWork OS app on your computer.";

const CHANGE_DELAY_MS = 150;
const MIN_READ_INTERVAL_MS = 1_000;
/** Films whose last answer is kept after the page left them, so they open at once. */
const KEPT_READERS = 40;

/** The preload's Studio, or null in the web build, where a stub would stand in for it. */
export function studioApi(): StudioAPI | null {
  if (typeof window === "undefined" || isBrowserHost()) return null;
  const api = window.electronAPI?.studio;
  return typeof api?.request === "function" && typeof api.onChanged === "function" ? api : null;
}

export async function studioRequest<K extends StudioMethodName>(
  method: K,
  input: StudioMethods[K]["input"],
): Promise<StudioMethods[K]["output"]> {
  const api = studioApi();
  if (!api) throw new Error(STUDIO_UNAVAILABLE);
  try {
    const answer = await api.request(method, input);
    // The folder of a new film may have become a workspace just now, which the sidebar shows.
    if (method === "films.save" || method === "projects.save")
      window.dispatchEvent?.(new Event(SIDEBAR_PROJECTS_EVENT));
    return answer;
  } catch (error) {
    throw new Error(ipcErrorMessage(error) || "That did not work. Try again.", { cause: error });
  }
}

// ---- Live reads ------------------------------------------------------------------------------

export interface StudioRead<T> {
  /** The last good answer. It stays while a new one is read and after a failed read. */
  data: T | null;
  /** Why the newest read failed; `data` may still hold an older answer. */
  error: string | null;
  /** No answer and no error yet. */
  loading: boolean;
  /** Reads again now, without waiting for a change. */
  refresh: () => Promise<void>;
}

const isEqual = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Shots, messages and turns have an id, the count of a shot names its shot. */
function entryKey(entry: unknown, index: number): unknown {
  const { id, shotId } = (entry ?? {}) as { id?: unknown; shotId?: unknown };
  return id ?? shotId ?? index;
}

function keepEntries(previous: readonly unknown[], next: readonly unknown[]): readonly unknown[] {
  const before = new Map(previous.map((entry, index) => [entryKey(entry, index), entry]));
  const kept = next.map((entry, index) => {
    const old = before.get(entryKey(entry, index));
    return isEqual(old, entry) ? old : entry;
  });
  const same = kept.length === previous.length && kept.every((entry, i) => entry === previous[i]);
  return same ? previous : kept;
}

/**
 * `next`, with everything that did not change replaced by what `previous` holds: the whole
 * answer, its top-level parts, and the entries of lists.
 */
export function keepUnchanged<T>(previous: T | null, next: T): T {
  if (!previous || !next || typeof previous !== "object" || typeof next !== "object") return next;
  if (Array.isArray(next)) {
    return Array.isArray(previous) ? (keepEntries(previous, next) as T) : next;
  }
  const before = previous as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  let same = Object.keys(before).length === Object.keys(next).length;
  for (const [key, value] of Object.entries(next)) {
    const old = before[key];
    kept[key] =
      Array.isArray(old) && Array.isArray(value)
        ? keepEntries(old, value)
        : isEqual(old, value)
          ? old
          : value;
    same &&= kept[key] === old;
  }
  return same ? previous : (kept as T);
}

const isHidden = () => typeof document !== "undefined" && document.visibilityState === "hidden";

/** One live answer, shared by every component that shows it. Exported for tests. */
export class LiveReader<T> {
  private snapshot: StudioRead<T>;
  private readonly listeners = new Set<() => void>();
  private disconnect: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  /** A change came during a read or while the window was hidden. */
  private dirty = false;
  /** Somebody asked for an answer newer than the one being read. */
  private again = false;
  private startedAt = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly read: () => Promise<T>,
    readonly matches: (change: StudioChange) => boolean,
  ) {
    this.snapshot = { data: null, error: null, loading: true, refresh: this.refresh };
  }

  getSnapshot = (): StudioRead<T> => this.snapshot;

  get active(): boolean {
    return this.listeners.size > 0;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) this.connect();
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) this.close();
    };
  };

  refresh = (): Promise<void> => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.run().finally(() => {
      this.running = null;
      if (this.dirty) this.schedule();
    });
    return this.running;
  };

  /** Shows a change that is already known, without waiting for the next read. */
  patch(change: (data: T) => T): void {
    if (this.snapshot.data === null) return;
    const data = keepUnchanged(this.snapshot.data, change(this.snapshot.data));
    if (data !== this.snapshot.data) this.publish({ data });
  }

  private connect(): void {
    const api = studioApi();
    if (!api) {
      this.publish({ error: STUDIO_UNAVAILABLE, loading: false });
      return;
    }
    const stop = api.onChanged((change) => {
      if (this.matches(change)) this.schedule();
    });
    const shown = () => {
      if (this.dirty && !isHidden()) this.schedule();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", shown);
    this.disconnect = () => {
      stop();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", shown);
    };
    void this.refresh();
  }

  private close(): void {
    this.disconnect?.();
    this.disconnect = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.dirty = false;
    this.again = false;
  }

  private schedule(): void {
    if (!this.active) return;
    if (this.running || isHidden()) {
      this.dirty = true;
      return;
    }
    this.dirty = false;
    // Not pushed back by later changes: during a render they never stop.
    this.timer ??= setTimeout(
      () => {
        this.timer = null;
        void this.refresh();
      },
      Math.max(CHANGE_DELAY_MS, this.startedAt + MIN_READ_INTERVAL_MS - Date.now()),
    );
  }

  private async run(): Promise<void> {
    do {
      this.again = false;
      this.dirty = false;
      this.startedAt = Date.now();
      try {
        const answer = await this.read();
        const data = keepUnchanged(this.snapshot.data, answer);
        if (data !== this.snapshot.data || this.snapshot.error || this.snapshot.loading) {
          this.publish({ data, error: null, loading: false });
        }
      } catch (error) {
        this.publish({
          error: error instanceof Error ? error.message : String(error),
          loading: false,
        });
      }
    } while (this.again);
  }

  private publish(change: Partial<StudioRead<T>>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }
}

const readers = new Map<string, LiveReader<unknown>>();

function readerFor<T>(
  key: string,
  read: () => Promise<T>,
  matches: (change: StudioChange) => boolean,
): LiveReader<T> {
  const existing = readers.get(key) as LiveReader<T> | undefined;
  if (existing) return existing;
  for (const [oldKey, reader] of readers) {
    if (readers.size < KEPT_READERS) break;
    if (!reader.active) readers.delete(oldKey);
  }
  const reader = new LiveReader(read, matches);
  readers.set(key, reader as LiveReader<unknown>);
  return reader;
}

/** Forgets every answer. For tests. */
export function resetStudioReaders(): void {
  readers.clear();
  recentShots.clear();
}

// ---- Shots that were just saved ----------------------------------------------------------------

type FilmShots = Pick<StudioFilmSnapshot, "shots">;

/**
 * What the window knows about the shots of a film before the next read does: shots as the main
 * process saved them, and an order that was just chosen. Reading a film can take a second or two
 * on a busy drive, and until then every save would start from the old notes. Exported for tests.
 */
export class RecentShots {
  private readonly shots = new Map<string, StudioShot>();
  private order: { ids: readonly string[]; saved: boolean } | null = null;

  keep(shots: readonly StudioShot[]): void {
    for (const shot of shots) this.shots.set(shot.id, shot);
  }

  /** It was removed. */
  forget(shotId: string): void {
    this.shots.delete(shotId);
  }

  choose(ids: readonly string[]): void {
    this.order = { ids, saved: false };
  }

  /** An order that could not be saved is dropped, unless a newer one was chosen meanwhile. */
  settle(ids: readonly string[], saved: boolean): void {
    if (this.order?.ids !== ids) return;
    this.order = saved ? { ids, saved } : null;
  }

  /** Call it when a read starts, and the result with its answer, which holds all saved before. */
  startRead(): <T extends FilmShots>(answer: T) => T {
    const shots = [...this.shots.values()];
    const order = this.order?.saved ? this.order : null;
    return (answer) => {
      for (const shot of shots) {
        if (this.shots.get(shot.id) === shot) this.shots.delete(shot.id);
      }
      if (order && this.order === order) this.order = null;
      return this.apply(answer);
    };
  }

  apply<T extends FilmShots>(answer: T): T {
    if (this.shots.size === 0 && !this.order) return answer;
    const places = new Map(this.order?.ids.map((id, index) => [id, index]));
    // A shot that was just added can be selected at once.
    const known = new Set(answer.shots.map((shot) => shot.id));
    const added = [...this.shots.values()].filter((shot) => !known.has(shot.id));
    return {
      ...answer,
      shots: [...answer.shots, ...added].map((shot) => {
        const saved = this.shots.get(shot.id);
        const newest = saved && saved.updatedAt >= shot.updatedAt ? saved : shot;
        return { ...newest, position: places.get(shot.id) ?? shot.position };
      }),
    };
  }
}

const recentShots = new Map<string, RecentShots>();

function recentShotsOf(filmId: string): RecentShots {
  const known = recentShots.get(filmId) ?? new RecentShots();
  recentShots.set(filmId, known);
  return known;
}

const filmReader = (filmId: string) =>
  readers.get(`film:${filmId}`) as LiveReader<StudioPageData> | undefined;

const showRecentShots = (filmId: string) =>
  filmReader(filmId)?.patch((film) => recentShotsOf(filmId).apply(film));

/** Shows the shots in this order now. Send the same list with `shots.reorder` to save it. */
export function showShotOrder(filmId: string, shotIds: string[]): void {
  recentShotsOf(filmId).choose(shotIds);
  showRecentShots(filmId);
}

/** Lets the film page show what a request changed, or take back what it could not change. */
function noteShots<K extends StudioMethodName>(
  method: K,
  input: StudioMethods[K]["input"],
  answer: { value: StudioMethods[K]["output"] } | null,
): void {
  if (method === "shots.reorder") {
    const { filmId, shotIds } = input as StudioMethods["shots.reorder"]["input"];
    recentShotsOf(filmId).settle(shotIds, answer !== null);
    if (!answer) void filmReader(filmId)?.refresh();
  } else if (answer && method === "shots.remove") {
    const { filmId, shotId } = input as StudioMethods["shots.remove"]["input"];
    recentShotsOf(filmId).forget(shotId);
  } else if (answer && (method === "shots.save" || method === "shots.saveMany")) {
    const { filmId } = input as { filmId: string };
    recentShotsOf(filmId).keep([answer.value].flat() as StudioShot[]);
    showRecentShots(filmId);
  }
}

const NOTHING: StudioRead<never> = {
  data: null,
  error: null,
  loading: false,
  refresh: async () => undefined,
};
const subscribeToNothing = () => () => undefined;
const readNothing = () => NOTHING;

function useReader<T>(reader: LiveReader<T> | null): StudioRead<T> {
  const read = reader?.getSnapshot ?? readNothing;
  return useSyncExternalStore<StudioRead<T>>(reader?.subscribe ?? subscribeToNothing, read, read);
}

/** Flatten the optional media module only for the existing pane components. The project
 * itself retains its discriminated shape. No frame rate or dimensions are ever invented. */
export type StudioPageData = Omit<StudioFilmSnapshot, "film"> & {
  film: StudioProject;
  serverFolder?: string;
  items?: StudioProjectSnapshot["items"];
  outputs?: StudioProjectSnapshot["outputs"];
};
export function projectPageData({
  project,
  media,
  ...common
}: StudioProjectSnapshot): StudioPageData {
  return {
    ...common,
    film: project,
    ...(media ?? { shots: [], progress: [], notes: [], cuts: [] }),
  };
}

const ofFilm = (filmId: string) => (change: StudioChange) =>
  change.scope !== "turn" &&
  (change.filmId === filmId || (change.filmId === undefined && change.scope !== "machines"));

export function useStudioProjects(archived = false): StudioRead<StudioProjectSummary[]> {
  return useReader(
    readerFor(
      `films:${archived}`,
      () => studioRequest("projects.list", { archived }),
      ({ scope }) => scope === "films" || scope === "film" || scope === "progress",
    ),
  );
}

/** Null reads nothing. */
export function useStudioProject(filmId: string | null): StudioRead<StudioPageData> {
  return useReader(
    filmId
      ? readerFor(
          `film:${filmId}`,
          () => {
            const withRecentShots = recentShotsOf(filmId).startRead();
            return studioRequest("projects.get", { projectId: filmId })
              .then(projectPageData)
              .then(withRecentShots);
          },
          ofFilm(filmId),
        )
      : null,
  );
}

export function useStudioMachines(active = true): StudioRead<StudioMachinesSnapshot> {
  return useReader(
    active
      ? readerFor(
          "machines",
          () => studioRequest("machines.get", {}),
          ({ scope }) => scope === "machines",
        )
      : null,
  );
}

/** What the agents wrote and did in their own sessions, live and newest first. */
export function useStudioUpdates(filmId: string): StudioRead<StudioUpdate[]> {
  return useReader(
    readerFor(
      `updates:${filmId}`,
      () => studioRequest("seats.updates", { filmId }),
      (change) =>
        change.scope === "film"
          ? change.filmId === undefined || change.filmId === filmId
          : change.scope === "turn",
    ),
  );
}

/** Turns of an agent on a server, live. Null reads nothing. */
export function useStudioTurns(filmId: string, seatId: string | null): StudioRead<StudioTurn[]> {
  return useReader(
    seatId
      ? readerFor(
          `turns:${seatId}`,
          () => studioRequest("seats.turns", { filmId, seatId }),
          (change) => change.scope === "turn" && change.seatId === seatId,
        )
      : null,
  );
}

/**
 * While the page is on screen, the main process counts frames and reads machines more often.
 * A hidden or closed page asks for nothing.
 */
export function useStudioWatch(filmId: string | null, machines: boolean): void {
  const visible = usePageVisible();
  useEffect(() => {
    if (!visible || !studioApi() || (!filmId && !machines)) return;
    // A missed watch only makes readings slower, so its failure needs no words.
    const watch = (input: StudioMethods["films.watch"]["input"]) =>
      void studioRequest("films.watch", input).catch(() => undefined);
    watch({ filmId, machines });
    return () => watch({ filmId: null, machines: false });
  }, [filmId, machines, visible]);
}

// ---- Actions ---------------------------------------------------------------------------------

/** Requests that only read; everything else is followed by a fresh read of what it changed. */
const READ_ONLY = new Set<StudioMethodName>([
  "projects.list",
  "projects.get",
  "outputs.preview",
  "outputs.reveal",
  "outputs.pick",
  "jobs.remoteFiles",
  "films.list",
  "films.get",
  "films.pickFolder",
  "films.watch",
  "shots.detect",
  "shots.frame",
  "seats.turns",
  "seats.updates",
  "seats.picture",
  "seats.sound",
  "seats.ofSession",
  "seats.remoteFiles",
  "messages.older",
  "messages.picture",
  "cuts.detect",
  "cuts.picture",
  "machines.get",
  "jobs.preview",
  "jobs.log",
  "jobs.frame",
  "clouds.offers",
  "clouds.sshKeys",
  "rentals.ofTask",
  "machines.inClouds",
  "rentals.reviewEnd",
  "accounts.signIn",
]);

const MACHINE_METHOD = /^(machines|jobs|clouds|rentals|accounts)\./;

function refreshAfter(method: StudioMethodName, input: unknown): void {
  if (READ_ONLY.has(method)) return;
  const ids = input as { filmId?: string; projectId?: string; id?: string };
  const filmId = ids.filmId ?? ids.projectId ?? (method === "projects.save" ? ids.id : undefined);
  const changes: StudioChange[] = [];
  if (/^(films|projects|items|outputs)\./.test(method)) changes.push({ scope: "films" });
  if (filmId) changes.push({ scope: "film", filmId });
  if (MACHINE_METHOD.test(method)) changes.push({ scope: "machines" });
  for (const reader of readers.values()) {
    if (reader.active && changes.some((change) => reader.matches(change))) void reader.refresh();
  }
}

export type StudioResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface StudioActions {
  /**
   * Sends one request under a name you choose, such as `shot-status:<id>`. The name carries its
   * pending state and its error. While it is pending, the same request again sends nothing and
   * gets the first one's answer, so a double click cannot rent two machines. A different one is
   * refused, because it was not done; the name then carries that as its error.
   */
  request: <K extends StudioMethodName>(
    key: string,
    method: K,
    input: StudioMethods[K]["input"],
  ) => Promise<StudioResult<StudioMethods[K]["output"]>>;
  isPending: (key: string) => boolean;
  errorOf: (key: string) => string | null;
  clearError: (key: string) => void;
}

export type ActionState = { pending: true } | { pending: false; error: string };

const REFUSED =
  "The last change was not made, because the one before it was still on its way. Try it again.";

/** The requests of one component. `setState` gets null when nothing is left to show. For tests. */
export function createStudioRequests(setState: (key: string, state: ActionState | null) => void) {
  interface Running {
    asked: string;
    refused: boolean;
    work: Promise<StudioResult<unknown>>;
  }
  const running = new Map<string, Running>();

  const request: StudioActions["request"] = (key, method, input) => {
    type Output = StudioMethods[typeof method]["output"];
    const asked = JSON.stringify([method, input]);
    const open = running.get(key);
    if (open?.asked === asked) return open.work as Promise<StudioResult<Output>>;
    if (open) {
      open.refused = true;
      return Promise.resolve({ ok: false, error: REFUSED });
    }
    setState(key, { pending: true });
    const work = studioRequest(method, input).then(
      (value): StudioResult<Output> => {
        const refused = running.get(key)?.refused;
        running.delete(key);
        noteShots(method, input, { value });
        setState(key, refused ? { pending: false, error: REFUSED } : null);
        refreshAfter(method, input);
        return { ok: true, value };
      },
      (error: unknown): StudioResult<Output> => {
        const message = error instanceof Error ? error.message : String(error);
        running.delete(key);
        noteShots(method, input, null);
        setState(key, { pending: false, error: message });
        return { ok: false, error: message };
      },
    );
    running.set(key, { asked, refused: false, work });
    return work;
  };

  return { request, isRunning: (key: string) => running.has(key) };
}

/** Pending states and errors live as long as the component that calls this. */
export function useStudioActions(): StudioActions {
  const [states, setStates] = useState<Readonly<Record<string, ActionState>>>({});
  const setState = useCallback((key: string, state: ActionState | null) => {
    setStates((current) => {
      if (!state && !current[key]) return current;
      const { [key]: _old, ...rest } = current;
      return state ? { ...rest, [key]: state } : rest;
    });
  }, []);
  const [{ request, isRunning }] = useState(() => createStudioRequests(setState));

  return useMemo(
    () => ({
      request,
      isPending: (key) => states[key]?.pending === true,
      errorOf: (key) => {
        const state = states[key];
        return state && !state.pending ? state.error : null;
      },
      clearError: (key) => {
        if (!isRunning(key)) setState(key, null);
      },
    }),
    [isRunning, request, setState, states],
  );
}

// ---- Clock -----------------------------------------------------------------------------------

interface Clock {
  now: number;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setInterval> | null;
}

const clocks = new Map<number, Clock>();

/** The time, renewed every `everyMs`. Components with the same interval change together. */
export function useStudioNow(everyMs = 15_000): number {
  const subscribe = useCallback(
    (listener: () => void) => {
      const clock = clockFor(everyMs);
      clock.listeners.add(listener);
      clock.timer ??= setInterval(() => {
        clock.now = Date.now();
        for (const changed of clock.listeners) changed();
      }, everyMs);
      return () => {
        clock.listeners.delete(listener);
        if (clock.listeners.size > 0) return;
        if (clock.timer) clearInterval(clock.timer);
        clocks.delete(everyMs);
      };
    },
    [everyMs],
  );
  const read = () => clockFor(everyMs).now;
  return useSyncExternalStore(subscribe, read, read);
}

function clockFor(everyMs: number): Clock {
  let clock = clocks.get(everyMs);
  if (!clock) {
    clock = { now: Date.now(), listeners: new Set(), timer: null };
    clocks.set(everyMs, clock);
  }
  return clock;
}
