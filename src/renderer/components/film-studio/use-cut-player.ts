/**
 * The two hooks behind CutPlayer.
 *
 *   useCutVersion counts the files that lay at the place of a cut
 *   useCutMedia   the address of a cut's file: a stream for videos, the picture itself for stills
 *   usePlayback   plays one video, or two in step, and moves both to an exact frame
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { createVideoObjectUrl, hasMediaUrlExpired } from "../../utils/videoPlayback";
import type { StudioCut } from "../../../shared/studio";
import {
  clampFrame,
  frameAt,
  frameTime,
  frameTotal,
  shuttle,
  type FrameClock,
  type PlayerCommand,
} from "./cut-playback";

export interface CutMedia {
  kind: "video" | "image";
  url: string;
  readAt: number;
}

export interface CutMediaState {
  media: CutMedia | null;
  /** Why there is nothing to see. */
  problem: string | null;
  /** Reads the file again; the old address stays until the new one is here. */
  reload: () => void;
  /** Reads it again only when the address has run out. Answers whether it had. */
  renew: () => boolean;
}

interface MediaState {
  path: string | null;
  version: string | undefined;
  media: CutMedia | null;
  problem: string | null;
}

async function readCut(path: string, workspacePath: string): Promise<CutMedia> {
  const answer = await window.electronAPI.readFileForViewer(path, workspacePath);
  if (!answer.success || !answer.data) {
    throw new Error(answer.error || "The file could not be read.");
  }
  const { fileType, playbackUrl, content } = answer.data;
  const readAt = Date.now();
  if (fileType === "video" && playbackUrl) {
    const url = createVideoObjectUrl(playbackUrl);
    if (url) return { kind: "video", url, readAt };
  }
  if (fileType === "image" && content) return { kind: "image", url: content, readAt };
  throw new Error("CoWork OS can't show this kind of file.");
}

/**
 * Goes up when a cut was handed in again or another file lies there. The first word about the
 * file can come after the cut itself, from a slow drive, and is no new version.
 */
export function useCutVersion({ id, createdAt, fileVersion }: StudioCut): number {
  const [seen, setSeen] = useState({ id, createdAt, fileVersion, version: 0 });
  const again = id !== seen.id || createdAt !== seen.createdAt;
  // What was known stays known while the drive does not answer.
  const known = fileVersion ?? (again ? undefined : seen.fileVersion);
  const replaced = !again && seen.fileVersion !== undefined && known !== seen.fileVersion;
  const version = seen.version + (again || replaced ? 1 : 0);
  if (again || known !== seen.fileVersion) {
    setSeen({ id, createdAt, fileVersion: known, version });
  }
  return version;
}

/**
 * Null reads nothing. Another `version` means that another file lies there. The picture of the
 * one before goes at once: a decision must not be made on it.
 */
export function useCutMedia(
  path: string | null,
  workspacePath: string,
  version?: string,
): CutMediaState {
  const [state, setState] = useState<MediaState>({ path, version, media: null, problem: null });
  const [attempt, setAttempt] = useState(0);
  const isCurrent = state.path === path && state.version === version;
  const media = isCurrent ? state.media : null;
  /**
   * Reading can convert the whole video. A file that is still being written is another version at
   * each look, so the next read waits for the one before and only the latest is done.
   */
  const reading = useRef<{ path: string; done: Promise<void> } | null>(null);

  useEffect(() => {
    if (path === null) return;
    let current = true;
    const read = async () => {
      if (!current) return;
      try {
        const found = await readCut(path, workspacePath);
        if (current) setState({ path, version, media: found, problem: null });
        else if (found.url.startsWith("blob:")) URL.revokeObjectURL(found.url);
      } catch (reason) {
        const problem = reason instanceof Error ? reason.message : String(reason);
        if (current) setState({ path, version, media: null, problem });
      }
    };
    const before = reading.current?.path === path ? reading.current.done : Promise.resolve();
    reading.current = { path, done: before.then(read) };
    return () => {
      current = false;
    };
  }, [attempt, path, version, workspacePath]);

  const url = state.media?.url;
  useEffect(() => {
    if (!url?.startsWith("blob:")) return;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const reload = useCallback(() => {
    setState((current) => ({ ...current, problem: null }));
    setAttempt((count) => count + 1);
  }, []);
  const latest = useRef(media);
  latest.current = media;
  const renew = useCallback(() => {
    const now = latest.current;
    if (!now || !hasMediaUrlExpired(now.url, now.readAt)) return false;
    reload();
    return true;
  }, [reload]);
  return { media, problem: isCurrent ? state.problem : null, reload, renew };
}

export interface Playback {
  primary: RefObject<HTMLVideoElement | null>;
  second: RefObject<HTMLVideoElement | null>;
  /** 0 rests; 1, 2, 4 forward; -1, -2, -4 backward. */
  speed: number;
  /** Frames of the first video; null until it is known. */
  total: number | null;
  show: (frame: number) => void;
  pause: () => void;
  run: (command: PlayerCommand) => void;
  onLoaded: (video: HTMLVideoElement) => void;
  onSeeked: (video: HTMLVideoElement) => void;
  /** The system or a headset paused it. */
  onPaused: (video: HTMLVideoElement) => void;
  onEnded: (video: HTMLVideoElement) => void;
}

/** From this distance on the second video jumps; below it runs a little faster or slower. */
const JUMP_SECONDS = 0.3;

export function usePlayback(fps: number, clock: FrameClock): Playback {
  const primary = useRef<HTMLVideoElement>(null);
  const second = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const speedNow = useRef(0);
  const totalNow = useRef<number | null>(null);
  /** The last wanted moment of a video that still looks for an earlier one. */
  const wanted = useRef(new WeakMap<HTMLVideoElement, number>());
  const stopLoop = useRef<() => void>(() => undefined);

  const move = useCallback(
    (video: HTMLVideoElement | null, frame: number) => {
      if (!video || video.readyState === 0) return;
      const time = Math.min(frameTime(frame, fps), Math.max(0, video.duration - 0.001));
      if (video.seeking) wanted.current.set(video, time);
      else video.currentTime = time;
    },
    [fps],
  );

  const place = useCallback(
    (frame: number) => {
      const next = clampFrame(frame, totalNow.current);
      clock.set(next);
      move(primary.current, next);
      move(second.current, next);
    },
    [clock, move],
  );

  const setRate = useCallback(
    (next: number) => {
      const video = primary.current;
      const other = second.current;
      const count = totalNow.current;
      stopLoop.current();
      stopLoop.current = () => undefined;
      if (!video || count === null) {
        // While a new version opens, a stop still counts, or it would start to play by itself.
        if (next === 0) {
          speedNow.current = 0;
          setSpeed(0);
        }
        return;
      }
      speedNow.current = next;
      setSpeed(next);
      if (next <= 0) {
        video.pause();
        other?.pause();
        place(clock.get());
        if (next < 0) stopLoop.current = rewind(count);
        return;
      }
      if (clock.get() >= count - 1) clock.set(0);
      for (const player of [video, other]) {
        if (!player || player.readyState === 0) continue;
        wanted.current.delete(player);
        const start = Math.min(frameTime(clock.get(), fps), Math.max(0, player.duration - 0.001));
        if (player.seeking || Math.abs(player.currentTime - start) > 1 / fps) {
          player.currentTime = start;
        }
        player.playbackRate = next;
        // A newer address or a pause ends the wait for playing; neither is a problem.
        player.play().catch((error: unknown) => {
          const ended = error instanceof DOMException && error.name === "AbortError";
          if (!ended && player === primary.current) setRate(0);
        });
      }
      stopLoop.current = follow(video, count);

      function follow(playing: HTMLVideoElement, frames: number) {
        return watchFrames(playing, fps, (frame) => {
          if (speedNow.current <= 0) return;
          clock.set(clampFrame(frame, frames));
          keepTogether(playing, second.current, speedNow.current, fps);
        });
      }

      /** Browsers don't play backward, so the frames are looked up one after another. */
      function rewind(frames: number) {
        const from = clock.get() > 0 ? clock.get() : frames - 1;
        const began = performance.now();
        const rate = Math.abs(next) * fps;
        let handle = 0;
        const tick = (now: number) => {
          const frame = from - Math.floor((Math.max(0, now - began) / 1_000) * rate);
          if (frame <= 0) {
            clock.set(0);
            setRate(0);
            return;
          }
          if (frame !== clock.get()) place(frame);
          handle = requestAnimationFrame(tick);
        };
        handle = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(handle);
      }
    },
    [clock, fps, place],
  );

  const pause = useCallback(() => {
    if (speedNow.current !== 0) setRate(0);
  }, [setRate]);

  const show = useCallback(
    (frame: number) => {
      pause();
      place(frame);
    },
    [pause, place],
  );

  const run = useCallback(
    (command: PlayerCommand) => {
      switch (command.kind) {
        case "step":
          return show(clock.get() + command.frames);
        case "seconds":
          return show(clock.get() + command.seconds * Math.round(fps));
        case "first":
          return show(0);
        case "last":
          return show((totalNow.current ?? 1) - 1);
        case "toggle":
          return setRate(speedNow.current === 0 ? 1 : 0);
        case "pause":
          return pause();
        case "forward":
          return setRate(shuttle(speedNow.current, 1));
        case "backward":
          return setRate(shuttle(speedNow.current, -1));
      }
    },
    [clock, fps, pause, setRate, show],
  );

  const onLoaded = useCallback(
    (video: HTMLVideoElement) => {
      if (video === primary.current) {
        const count = Number.isFinite(video.duration) ? frameTotal(video.duration, fps) : 1;
        totalNow.current = count;
        setTotal(count);
        clock.set(clampFrame(clock.get(), count));
      }
      // The same place again after the address was renewed, and the speed it had.
      if (speedNow.current > 0) setRate(speedNow.current);
      else move(video, clock.get());
    },
    [clock, fps, move, setRate],
  );

  const onSeeked = useCallback((video: HTMLVideoElement) => {
    const next = wanted.current.get(video);
    if (next === undefined) return;
    wanted.current.delete(video);
    video.currentTime = next;
  }, []);

  const onPaused = useCallback(
    (video: HTMLVideoElement) => {
      if (video === primary.current && video.paused && !video.ended && speedNow.current > 0) {
        setRate(0);
      }
    },
    [setRate],
  );

  const onEnded = useCallback(
    (video: HTMLVideoElement) => {
      if (video !== primary.current || speedNow.current <= 0) return;
      clock.set(clampFrame(Number.MAX_SAFE_INTEGER, totalNow.current));
      setRate(0);
    },
    [clock, setRate],
  );

  useEffect(() => () => stopLoop.current(), []);

  return {
    primary,
    second,
    speed,
    total,
    show,
    pause,
    run,
    onLoaded,
    onSeeked,
    onPaused,
    onEnded,
  };
}

/**
 * Tells the frame while it plays, until the returned function is called: of each picture as it is
 * drawn, or, for a cut that is only sound and draws none, of the moment that is heard.
 */
export function watchFrames(
  video: HTMLVideoElement,
  fps: number,
  onFrame: (frame: number) => void,
): () => void {
  let handle = 0;
  if (video.videoWidth > 0) {
    const tick = (_now: number, { mediaTime }: { mediaTime: number }) => {
      handle = video.requestVideoFrameCallback(tick);
      onFrame(frameAt(mediaTime, fps));
    };
    handle = video.requestVideoFrameCallback(tick);
    return () => video.cancelVideoFrameCallback(handle);
  }
  const tick = () => {
    handle = requestAnimationFrame(tick);
    // While its file opens again the time is 0, which is not the place it was at.
    if (video.readyState >= 2) onFrame(Math.floor(video.currentTime * fps));
  };
  handle = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(handle);
}

function keepTogether(
  first: HTMLVideoElement,
  second: HTMLVideoElement | null,
  speed: number,
  fps: number,
): void {
  if (!second || second.readyState === 0 || second.seeking) return;
  // A shorter one waits on its last picture.
  if (second.ended || first.currentTime >= second.duration) return;
  const ahead = second.currentTime - first.currentTime;
  if (Math.abs(ahead) > JUMP_SECONDS) second.currentTime = first.currentTime;
  const nudge = Math.abs(ahead) > 0.5 / fps ? Math.min(0.1, Math.max(-0.1, ahead * 2)) : 0;
  const rate = speed * (1 - nudge);
  if (Math.abs(second.playbackRate - rate) > 0.005) second.playbackRate = rate;
}
