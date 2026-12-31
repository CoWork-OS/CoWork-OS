/**
 * The saved meeting: a Markdown transcript in parts of a few minutes each, with when it was
 * recorded and what was recorded. Speakers aren't told apart.
 */
import type { MeetingCallAudio } from "../../../shared/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface TranscriptPart {
  index: number;
  /** What was said; empty when nothing was heard. Undefined when it couldn't be written down. */
  text?: string;
}

const pad = (value: number) => String(value).padStart(2, "0");

function clock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function day(date: Date): string {
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** "Meeting recording, 30 Nov 2026, 14:05", in local time. */
export function localMeetingTitle(startedAt: number, recovered = false): string {
  const date = new Date(startedAt);
  return `${recovered ? "Recovered meeting recording" : "Meeting recording"}, ${day(date)}, ${clock(date)}`;
}

/** "12:05" for minutes:seconds from the start, or "1:02:05" past an hour. */
export function offsetLabel(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

function durationLabel(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}

export function callAudioLabel(callAudio: MeetingCallAudio): string {
  switch (callAudio) {
    case "on":
      return "microphone and the computer's sound (the call)";
    case "lost":
      return "microphone and the computer's sound, until the computer's sound stopped part way";
    case "unavailable":
      return "microphone only (the computer's sound wasn't available)";
    default:
      return "microphone only";
  }
}

/**
 * What was said, as plain paragraphs: a line that would start a heading, list, quote, code
 * fence, HTML, table, link definition or underline in Markdown is escaped, so spoken words
 * can't fake the transcript's own structure.
 */
export function spokenText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim().replace(/^([#>*+\-`~<|=[_]|\d+[.)])/, "\\$1"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function buildLocalMeetingMarkdown(input: {
  title: string;
  startedAt: number;
  endedAt: number;
  callAudio: MeetingCallAudio;
  partMs: number;
  parts: TranscriptPart[];
}): string {
  const start = new Date(input.startedAt);
  const end = new Date(input.endedAt);
  const lines = [
    `# ${input.title}`,
    "",
    `- Recorded on this computer by CoWork OS, ${day(start)} from ${clock(start)} to ${clock(end)} (${durationLabel(input.endedAt - input.startedAt)})`,
    `- Audio: ${callAudioLabel(input.callAudio)}`,
    "- Speakers aren't told apart. This is what people said, written down by speech-to-text, and it may contain mistakes.",
    "",
    "## Transcript",
  ];
  const sorted = [...input.parts].sort((a, b) => a.index - b.index);
  for (const part of sorted) {
    const from = part.index * input.partMs;
    const to = Math.min((part.index + 1) * input.partMs, input.endedAt - input.startedAt);
    lines.push("", `### ${offsetLabel(from)}–${offsetLabel(Math.max(from, to))}`, "");
    if (part.text === undefined) {
      lines.push("_This part couldn't be written down._");
    } else {
      lines.push(spokenText(part.text) || "_Nothing was heard._");
    }
  }
  return `${lines.join("\n")}\n`;
}
