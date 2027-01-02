/**
 * A picture of a finished frame, made by the main process (also from OpenEXR).
 *
 * Only pictures on screen are asked for, at most three at a time, and one that nobody waits for
 * any more is not asked for at all: during stepping most requests are out of date before their
 * turn. The old picture stays until the new one is here. Use PICTURE_SMALL for everything up to
 * 160 px wide and PICTURE_LARGE for the big one, so that the same picture is made once.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type { StudioCut } from "../../../shared/studio";
import { useThrottledValue } from "../../hooks/useThrottledValue";
import { studioRequest } from "../../state/film-studio-store";

export const PICTURE_SMALL = 320;
export const PICTURE_LARGE = 1280;

export interface FrameRequest {
  filmId: string;
  shotId: string;
  frame: number;
  width: number;
  /** Names the state of the file (`pictureVersion`); a frame drawn again gets a new picture. */
  version?: string | number;
  /** A version of the shot to show instead of a frame. */
  cutId?: string;
}

export type FrameAnswer = { dataUrl: string } | { problem: string };

const frameKeyOf = ({ filmId, shotId, frame, width, version = "", cutId = "" }: FrameRequest) =>
  `${filmId}/${shotId}/${frame}/${width}/${version}/${cutId}`;

interface Waiting<R> {
  request: R;
  wanted: number;
  promise: Promise<FrameAnswer | null>;
  resolve: (answer: FrameAnswer | null) => void;
}

/** Loads pictures in order and keeps the last ones. */
export class PictureLoader<R> {
  private readonly answers = new Map<string, FrameAnswer>();
  private readonly waiting = new Map<string, Waiting<R>>();
  private readonly queue: string[] = [];
  private characters = 0;
  private active = 0;

  constructor(
    /** The same key means the same picture. */
    private readonly keyOf: (request: R) => string,
    private readonly fetchPicture: (request: R) => Promise<FrameAnswer>,
    private readonly atOnce = 3,
    private readonly keptCharacters = 48_000_000,
  ) {}

  peek(request: R): string | null {
    const answer = this.answers.get(this.keyOf(request));
    return answer && "dataUrl" in answer ? answer.dataUrl : null;
  }

  /** `release` when the answer is not needed any more; unasked ones are then dropped. */
  load(request: R): { promise: Promise<FrameAnswer | null>; release: () => void } {
    const key = this.keyOf(request);
    const known = this.answers.get(key);
    if (known) {
      this.answers.delete(key);
      this.answers.set(key, known);
      return { promise: Promise.resolve(known), release: () => undefined };
    }
    let entry = this.waiting.get(key);
    if (!entry) {
      let resolve: Waiting<R>["resolve"] = () => undefined;
      const promise = new Promise<FrameAnswer | null>((done) => {
        resolve = done;
      });
      entry = { request, wanted: 0, promise, resolve };
      this.waiting.set(key, entry);
      this.queue.push(key);
    }
    entry.wanted += 1;
    const asked = entry;
    let released = false;
    this.next();
    return {
      promise: asked.promise,
      release: () => {
        if (!released) asked.wanted -= 1;
        released = true;
      },
    };
  }

  private next(): void {
    while (this.active < this.atOnce) {
      const key = this.queue.shift();
      if (key === undefined) return;
      const entry = this.waiting.get(key);
      if (!entry) continue;
      if (entry.wanted <= 0) {
        this.waiting.delete(key);
        entry.resolve(null);
        continue;
      }
      this.active += 1;
      void this.fetchPicture(entry.request)
        .catch((error: unknown): FrameAnswer => ({
          problem: error instanceof Error ? error.message : String(error),
        }))
        .then((answer) => {
          this.active -= 1;
          this.waiting.delete(key);
          this.keep(key, answer);
          entry.resolve(answer);
          this.next();
        });
    }
  }

  private keep(key: string, answer: FrameAnswer): void {
    // A problem can be solved outside CoWork (ffmpeg installed), so it is asked again next time.
    if (!("dataUrl" in answer)) return;
    this.answers.set(key, answer);
    this.characters += answer.dataUrl.length;
    for (const [oldKey, old] of this.answers) {
      if (this.characters <= this.keptCharacters || oldKey === key) break;
      this.answers.delete(oldKey);
      this.characters -= "dataUrl" in old ? old.dataUrl.length : 0;
    }
  }
}

/** Pictures of finished frames. Exported for tests. */
export class FramePictureLoader extends PictureLoader<FrameRequest> {
  constructor(
    fetchFrame: (request: FrameRequest) => Promise<FrameAnswer>,
    atOnce?: number,
    keptCharacters?: number,
  ) {
    super(frameKeyOf, fetchFrame, atOnce, keptCharacters);
  }
}

const pictures = new FramePictureLoader(({ filmId, shotId, frame, width, cutId }) =>
  cutId
    ? studioRequest("cuts.picture", { filmId, cutId, width })
    : studioRequest("shots.frame", { filmId, shotId, frame, width }),
);

/** While frames are being drawn, the newest one changes often; a picture every 5 s is enough. */
const NEWEST_EVERY_MS = 5_000;

export function FramePicture({
  filmId,
  shotId,
  frame: finished,
  cut,
  version: frameVersion,
  width = PICTURE_SMALL,
  alt = "",
  explain = false,
  live = false,
  fallback,
  className,
}: {
  filmId: string;
  shotId: string;
  /** Null draws an empty frame. */
  frame: number | null;
  /** A version to show instead of a frame, for a shot without frames. */
  cut?: StudioCut;
  version?: string | number;
  width?: number;
  /** Empty when the text beside it already says which frame it is. */
  alt?: string;
  /** Shows why there is no picture; otherwise the reason is only the tooltip. */
  explain?: boolean;
  /** It follows the newest frame, so it changes at most every five seconds. */
  live?: boolean;
  /** Shown while there is no picture. */
  fallback?: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const onScreen = useOnScreen(ref);
  const frame = cut ? 0 : finished;
  const version = cut ? (cut.fileVersion ?? cut.createdAt) : frameVersion;
  const wanted =
    frame === null ? "" : JSON.stringify({ filmId, shotId, frame, width, version, cutId: cut?.id });
  const asked = useThrottledValue(wanted, live ? NEWEST_EVERY_MS : 0);
  const [shown, setShown] = useState<{
    shot: string;
    frame: number | null;
    answer: FrameAnswer | null;
  }>(() => ({ shot: shotId, frame, answer: peekAnswer(wanted) }));
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!asked) {
      setShown({ shot: shotId, frame: null, answer: null });
      setLoading(false);
      return;
    }
    if (!onScreen) return;
    let current = true;
    const request = JSON.parse(asked) as FrameRequest;
    const { promise, release } = pictures.load(request);
    setLoading(true);
    void promise.then((answer) => {
      if (!current || !answer) return;
      setShown({ shot: request.shotId, frame: request.frame, answer });
      setLoading(false);
    });
    return () => {
      current = false;
      setLoading(false);
      release();
    };
  }, [asked, onScreen, shotId]);

  // Another shot's picture must not stand in while this one's loads.
  const answer = shown.shot === shotId ? shown.answer : peekAnswer(wanted);
  // The number beside it already names the next frame. A live one is at most a few seconds old.
  const stale = !live && answer !== null && shown.shot === shotId && shown.frame !== frame;
  const problem = answer && "problem" in answer ? answer.problem : null;
  return (
    <span
      ref={ref}
      className={className ? `fs-frame ${className}` : "fs-frame"}
      title={problem && !explain ? problem : undefined}
      aria-busy={loading || undefined}
      data-empty={frame === null || undefined}
      data-stale={stale || undefined}
    >
      {answer && "dataUrl" in answer && <img src={answer.dataUrl} alt={alt} draggable={false} />}
      {fallback && !(answer && "dataUrl" in answer) && (
        <span className="fs-frame-note">{fallback}</span>
      )}
      {problem && explain && <span className="fs-frame-note">{problem}</span>}
      {explain && !answer && loading && (
        <span className="fs-frame-note loading-note">Making the picture…</span>
      )}
    </span>
  );
}

function peekAnswer(wanted: string): FrameAnswer | null {
  const dataUrl = wanted ? pictures.peek(JSON.parse(wanted) as FrameRequest) : null;
  return dataUrl ? { dataUrl } : null;
}

/** True while the element is on screen or close to it. */
export function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [onScreen, setOnScreen] = useState(false);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver === "undefined") {
      setOnScreen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setOnScreen(entries.at(-1)?.isIntersecting === true),
      { rootMargin: "120px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return onScreen;
}
