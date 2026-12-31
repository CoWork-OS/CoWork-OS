/** What the readers of both programs share: the result of reading, and short readable texts. */
import type { StudioServerProgram, StudioTurn, StudioTurnEvent } from "../../../shared/studio";
import { redactSecrets } from "../../memory/sensitive-content";

const MAX_TEXT = 20_000;
const MAX_THINKING = 6_000;
const MAX_SUMMARY = 240;

/** What the program said about the whole turn, as opposed to its single steps. */
export interface TurnFacts {
  /** Id of the conversation, needed to go on with it. */
  sessionId?: string;
  usage?: StudioTurn["usage"];
  /** The program reported the end of a turn, well or badly. */
  finished: boolean;
  /** Why the turn failed, in the program's own words. Cleared when it goes on after all. */
  problem?: string;
  /** The program's own category of the problem, when it gives one. */
  problemKind?: "signed_out" | "limit";
  /** When the usage limit ends, in milliseconds. */
  limitResetsAt?: number;
}

/** Reads the output of one turn line by line. Unknown and damaged lines are passed over. */
export interface TurnReader {
  readonly facts: TurnFacts;
  line(text: string): StudioTurnEvent[];
  /** Text that was still being written when the output ended. */
  flush(): StudioTurnEvent[];
}

export type Fields = Record<string, unknown>;

export const isFields = (value: unknown): value is Fields =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
export const fields = (value: unknown): Fields => (isFields(value) ? value : {});
export const str = (value: unknown): string => (typeof value === "string" ? value : "");
export const list = (value: unknown): Fields[] =>
  Array.isArray(value) ? value.filter(isFields) : [];
export const count = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

/** One line of JSON as an object, or null for noise. */
export function parseLine(line: string): Fields | null {
  const text = line.trim();
  if (!text.startsWith("{")) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isFields(value) ? value : null;
  } catch {
    return null;
  }
}

function clean(value: string, limit: number): string {
  // The cut comes first, so a huge text costs nothing, and again last, since marks add length.
  const text = redactSecrets(value.slice(0, limit * 2)).text;
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export const longText = (value: string): string => clean(value.trim(), MAX_TEXT);
export const thinkingText = (value: string): string => clean(value.trim(), MAX_THINKING);

/** The first line that says something, short enough for one row. */
export function oneLine(value: string, limit = MAX_SUMMARY): string {
  const line =
    value
      .slice(0, 20_000)
      .split("\n")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .find(Boolean) ?? "";
  return clean(line, limit);
}

/** The last line that says something: for output, that is where the result stands. */
export function lastLine(value: string, limit = MAX_SUMMARY): string {
  const line =
    value
      .slice(-20_000)
      .split("\n")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .at(-1) ?? "";
  return clean(line, limit);
}

/** `bash -lc 'python3 render.py'` is shown as the command a person would type. */
export function commandSummary(command: string): string {
  const inner = /^(?:\/\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+([\s\S]+)$/.exec(command.trim())?.[1];
  let text = inner ?? command;
  const quoted = /^(['"])([\s\S]*)\1$/.exec(text.trim());
  if (inner && quoted) {
    text =
      quoted[1] === "'"
        ? quoted[2].replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'")
        : quoted[2].replace(/\\(["\\$`])/g, "$1");
  }
  return oneLine(text);
}

/** A path as people know it: relative to the folder the program works in. */
export function shownPath(file: string, folder: string | undefined): string {
  const base = folder?.replace(/\/+$/, "");
  return clean(
    base && file.startsWith(`${base}/`) ? file.slice(base.length + 1) : file,
    MAX_SUMMARY,
  );
}

export const PROGRAM_NAMES: Record<StudioServerProgram, string> = {
  claude: "Claude Code",
  codex: "Codex",
};
