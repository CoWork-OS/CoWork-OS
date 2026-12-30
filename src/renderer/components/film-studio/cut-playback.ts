/**
 * Frames, time and keys of the player of a cut. Pure, apart from FrameClock, which carries the
 * frame on screen to the few parts that show it without drawing the whole tab 24 times a second.
 */
import { useSyncExternalStore } from "react";

/** A moment inside the frame: its beginning may still show the one before. */
export const frameTime = (frame: number, fps: number) => (frame + 0.5) / fps;

/** The frame that begins at a moment, as the player reports what it draws. */
export const frameAt = (seconds: number, fps: number) => Math.max(0, Math.round(seconds * fps));

export const frameTotal = (seconds: number, fps: number) => Math.max(1, Math.round(seconds * fps));

export const clampFrame = (frame: number, total: number | null) =>
  Math.min(Math.max(0, Math.round(frame)), Math.max(0, (total ?? 1) - 1));

/** A picture instead of a video, told from its name before the file is read. */
export const isStill = (path: string) =>
  /\.(png|jpe?g|webp|gif|bmp|avif|tiff?|heic|exr|dpx)$/i.test(path);

export class FrameClock {
  private readonly listeners = new Set<() => void>();

  constructor(private frame = 0) {}

  readonly get = () => this.frame;

  readonly set = (frame: number) => {
    if (frame === this.frame) return;
    this.frame = frame;
    for (const listener of this.listeners) listener();
  };

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

export function useFrame(clock: FrameClock): number {
  return useSyncExternalStore(clock.subscribe, clock.get, clock.get);
}

export type PlayerCommand =
  | { kind: "step"; frames: number }
  | { kind: "seconds"; seconds: number }
  | { kind: "first" | "last" | "toggle" | "pause" | "forward" | "backward" }
  | { kind: "mute" | "note" | "fullscreen" };

/** Where a key was pressed. Fields keep all their keys; buttons keep Space and Enter. */
export type KeyPlace = "text" | "button" | "menu" | "other";

export function keyPlace(target: EventTarget | null): KeyPlace {
  if (!(target instanceof HTMLElement)) return "other";
  if (target.closest('[role="menu"], [role="dialog"], [role="alertdialog"]')) return "menu";
  if (target.isContentEditable || target.matches("textarea, select")) return "text";
  if (target instanceof HTMLInputElement) {
    if (target.type === "range") return "other";
    return target.type === "checkbox" ? "button" : "text";
  }
  return target.closest("button, a") ? "button" : "other";
}

const LETTERS: Record<string, PlayerCommand> = {
  j: { kind: "backward" },
  k: { kind: "pause" },
  l: { kind: "forward" },
  m: { kind: "mute" },
  n: { kind: "note" },
  f: { kind: "fullscreen" },
};

export function resolvePlayerKey(
  event: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean },
  place: KeyPlace,
): PlayerCommand | null {
  if (place === "text" || place === "menu") return null;
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  switch (event.key) {
    case "ArrowLeft":
    case "ArrowRight": {
      const by = event.key === "ArrowLeft" ? -1 : 1;
      return event.shiftKey ? { kind: "seconds", seconds: by } : { kind: "step", frames: by };
    }
    case "Home":
      return { kind: "first" };
    case "End":
      return { kind: "last" };
    case " ":
      return place === "button" ? null : { kind: "toggle" };
    default:
      return LETTERS[event.key.toLowerCase()] ?? null;
  }
}

/** Whether holding the key down goes on doing it. Playing and sound would only flicker. */
export const repeats = ({ kind }: PlayerCommand) => kind === "step" || kind === "seconds";

/** J and L as in an editor: the first press plays, further ones double the speed up to 4. */
export function shuttle(speed: number, direction: 1 | -1): number {
  if (Math.sign(speed) !== direction) return direction;
  return direction * Math.min(4, Math.abs(speed) * 2);
}
