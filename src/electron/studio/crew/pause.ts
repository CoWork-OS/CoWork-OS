/**
 * What a pause of the crew means for turns that already run. A turn of an agent can last for hours,
 * so it is asked to end after its present step, and goes on where it stopped when the pause ends.
 */
import type { StudioSeatState } from "../../../shared/studio";

/** Written into the running turn, or under the answer of its next Studio tool. */
export const PAUSE_NOTE =
  "From CoWork OS Studio: the crew was paused. Finish only the step you are in and then end this turn. Start nothing new, also no render or other long job, and leave your files so that you can go on from them. Close with one or two lines: what is done and what comes next. You are told when the pause ends.";

export const GO_ON_MESSAGE =
  "The pause is over. Go on where you stopped for it. If nothing was left to do, say so in one line.";

/** `told`: it was given the note. `next_call`: its program takes none during a turn, so a tool does it. */
export type PauseAsk = "told" | "next_call";

export const inATurn = (state: StudioSeatState): boolean =>
  state === "working" || state === "needs_you";

/**
 * Whether an agent that stopped for the pause goes on after it. One that was stopped since then,
 * or whose session is gone, waits for the person. One that the app's own end cut off does not.
 */
export const goesOnAfterPause = (reading: {
  state: StudioSeatState;
  interrupted?: boolean;
}): boolean => reading.state !== "stopped" || reading.interrupted === true;
