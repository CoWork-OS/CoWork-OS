/**
 * The numbered frames in a folder on a machine: a quick look at names, sizes and times, without
 * reading any file. What counts as a finished frame is decided from this and never from what a
 * program prints.
 */
import { BSD_FILE_STAT, GNU_FILE_STAT, modifiedSeconds, readRemoteStat } from "./remote-stat";
import type { GpuMachine } from "../../../shared/gpu-machines";
import { GpuMachineSshError, machineScript, type RemoteRunner } from "../../gpu-machines/ssh";
import {
  mainSequence,
  parseFrameName,
  SequenceCollector,
  sequenceOfJob,
  type FrameFile,
  type FrameSequence,
} from "../films/frame-names";

/** More files than any shot has; the rest of a runaway folder is not read. */
const MAX_FILES = 200_000;
const LIST_TIMEOUT_MS = 60_000;
/** Workers can write for a moment after the command is over. */
const AFTER_END_SECONDS = 15;

export interface RemoteFrame {
  frame: number;
  name: string;
  bytes: number;
  /** Seconds since the file changed, by the machine's own clock. */
  age: number;
  /** The version reported by the machine when this frame was listed. */
  stamp: string;
}

export interface RemoteFrames {
  /** Frames of the range that hold something, one per number, in order. */
  frames: RemoteFrame[];
  /** Names of empty frame files: a worker claimed the frame or stopped while writing. */
  empty: string[];
  /**
   * Other numbered files of the range that hold something, such as a depth or mask picture of a
   * frame. They don't count as frames, but they come back with them.
   */
  beside: RemoteFrame[];
  /** Age of the file that changed last, whatever it is; absent in an empty folder. */
  newestAge?: number;
}

/** How many seconds ago a job began and ended: the machine's clock need not agree with ours. */
export interface JobSpan {
  startedAgo: number;
  endedAgo?: number;
  /** When the next independent job began drawing overlapping frames. */
  nextAgo?: number;
  interrupted?: boolean;
}

export const spanOf = (
  { startedAt, endedAt, nextAt }: { startedAt: number; endedAt?: number; nextAt?: number },
  now: number,
): JobSpan => ({
  startedAgo: (now - startedAt) / 1000,
  ...(endedAt === undefined ? {} : { endedAgo: (now - endedAt) / 1000 }),
  ...(nextAt === undefined ? {} : { nextAgo: (now - nextAt) / 1000 }),
});

interface ListedFile {
  name: string;
  bytes: number;
  stamp: string;
}

// GNU find prints all it needs by itself; elsewhere stat does it for many files at once.
const LIST_SCRIPT = `
export LC_ALL=C
echo "now $(date +%s)"
cd "$base/$1/$2" 2>/dev/null || { echo end; exit 0; }
if find . -maxdepth 0 -printf '' >/dev/null 2>&1; then
  find . -maxdepth 1 -type f -printf '${GNU_FILE_STAT} %f\\n'
else
  find . -maxdepth 1 -type f -exec stat -f '${BSD_FILE_STAT} %N' {} +
fi || exit 98
echo end
`;

/**
 * Which of the files are the frames: by the rules that count them in the film's folder, and with
 * the times of a job, those it drew.
 */
export function selectFrames(
  files: readonly ListedFile[],
  range: { start: number; end: number },
  now: number,
  job?: JobSpan,
): RemoteFrames {
  const byName = new Map<string, ListedFile>();
  const names = new SequenceCollector();
  let newest: number | undefined;
  for (const file of files) {
    const changed = modifiedSeconds(file.stamp);
    if (newest === undefined || changed > newest) newest = changed;
    if (names.add(file.name)) byName.set(file.name, file);
  }
  const frames: RemoteFrame[] = [];
  const empty: string[] = [];
  const all = names.all();
  const finishedAt = ({ name }: FrameFile) => {
    const file = byName.get(name);
    return file?.bytes ? modifiedSeconds(file.stamp) : undefined;
  };
  const reservedAt = ({ name }: FrameFile) => {
    const file = byName.get(name);
    return file?.bytes === 0 ? modifiedSeconds(file.stamp) : undefined;
  };
  const ended = job?.endedAgo === undefined ? Infinity : now - job.endedAgo;
  const counted = job
    ? sequenceOfJob(
        all,
        range,
        {
          from: now - job.startedAgo,
          until: ended,
          lateUntil: ended + AFTER_END_SECONDS,
          interrupted: job.interrupted,
          ...(job.nextAgo === undefined ? {} : { next: now - job.nextAgo }),
        },
        finishedAt,
        reservedAt,
      )
    : mainSequence(all, range, (frame) => finishedAt(frame) !== undefined);
  const inRange = (sequence: FrameSequence | null) =>
    [...(sequence?.frames.values() ?? [])].flatMap(({ number, name }) => {
      const file = byName.get(name);
      return file && number >= range.start && number <= range.end ? [{ number, file }] : [];
    });
  for (const { number, file } of inRange(counted)) {
    if (file.bytes === 0) continue;
    frames.push({ ...file, frame: number, age: Math.max(0, now - modifiedSeconds(file.stamp)) });
  }
  // A job that failed before its first frame leaves what it reserved in a type that counts for
  // nothing yet.
  for (const sequence of all.filter(({ prefix }) => prefix === counted?.prefix)) {
    for (const { file } of inRange(sequence)) if (file.bytes === 0) empty.push(file.name);
  }
  const main = new Set([...empty, ...frames.map((frame) => frame.name)]);
  const beside: RemoteFrame[] = [];
  for (const file of byName.values()) {
    const number = parseFrameName(file.name)?.number;
    if (number === undefined || number < range.start || number > range.end) continue;
    if (file.bytes === 0 || main.has(file.name)) continue;
    beside.push({ ...file, frame: number, age: Math.max(0, now - modifiedSeconds(file.stamp)) });
  }
  return {
    frames: frames.sort((a, b) => a.frame - b.frame),
    empty,
    beside: beside.sort((a, b) => a.frame - b.frame || (a.name < b.name ? -1 : 1)),
    ...(newest === undefined ? {} : { newestAge: Math.max(0, now - newest) }),
  };
}

export async function listRemoteFrames(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    workFolder: string;
    remoteDir: string;
    start: number;
    end: number;
    /** Whose frames these are. */
    job?: JobSpan;
    signal?: AbortSignal;
  },
): Promise<RemoteFrames> {
  const files: ListedFile[] = [];
  let now: number | undefined;
  let complete = false;
  let rest = "";
  const line = (text: string) => {
    if (text === "end") complete = true;
    else if (text.startsWith("now ")) now = Number(text.slice(4));
    else {
      if (files.length >= MAX_FILES) throw new Error("Too many files to check this frame folder.");
      files.push(readRemoteStat(text));
    }
  };
  const result = await run(
    machine,
    machineScript(machine, LIST_SCRIPT, [input.workFolder, input.remoteDir]),
    {
      onStdout: async (stdout) => {
        stdout.setEncoding("utf8");
        for await (const chunk of stdout) {
          const lines = (rest + String(chunk)).split("\n");
          rest = lines.pop() ?? "";
          lines.forEach(line);
        }
      },
      timeoutMs: LIST_TIMEOUT_MS,
      signal: input.signal,
    },
  );
  if (result.exitCode !== 0 || !complete || !now) {
    throw new GpuMachineSshError(`${machine.name} could not list the frames.`);
  }
  return selectFrames(files, input, now, input.job);
}

/** The usual seconds between two finished frames, from the newest ones; needs three of them. */
export function secondsPerFrame(frames: readonly RemoteFrame[]): number | undefined {
  const ages = frames
    .map((frame) => frame.age)
    .sort((a, b) => a - b)
    .slice(0, 30);
  if (ages.length < 3) return undefined;
  return (ages[ages.length - 1] - ages[0]) / (ages.length - 1);
}

/** Workers that take frames in turn leave shorter gaps between those that are done. */
const WIDE_GAP = 16;

/**
 * Whether most frames lie far apart. A job for a whole range soon has frames beside one another,
 * also when several cards draw a part of it each.
 */
export function areScattered(frames: readonly Pick<RemoteFrame, "frame">[]): boolean {
  const numbers = frames.map(({ frame }) => frame).sort((a, b) => a - b);
  const wide = numbers.filter((number, i) => i > 0 && number - numbers[i - 1] > WIDE_GAP);
  return wide.length > 0 && wide.length > (numbers.length - 1) / 2;
}

const SLOWER_TIMES = 3;
/** Below this, a slower frame costs nobody anything. */
const SLOWER_SECONDS = 10;
/** Workers that finish together draw in bursts. Twice the frames then take clearly longer each. */
const UNEVEN = 1.5;

/**
 * The pace now beside the best one this job kept up, when it became much slower. Both are means
 * over several frames, because cards that work side by side finish theirs in bursts. How many
 * workers share a card is not known, so the span grows until it holds more than a part of a burst.
 */
export function slowerThanBefore(
  frames: readonly Pick<RemoteFrame, "age">[],
  job: { startedAgo: number; cards: number },
): { before: number; now: number } | undefined {
  const ages = frames
    .map((frame) => frame.age)
    .filter((age) => age < job.startedAgo)
    .sort((a, b) => a - b);
  const pace = (from: number, span: number) => (ages[from + span] - ages[from]) / span;
  /** The newest frames are left out. Infinity when there are too few others. */
  const best = (newest: number, span: number) => {
    let least = Infinity;
    for (let from = newest; from + span < ages.length; from += 1) {
      least = Math.min(least, pace(from, span));
    }
    return least;
  };
  let span = Math.max(4, 2 * job.cards);
  // Zero is the inside of a burst. Without frames to compare, both are Infinity and it ends.
  while (best(span, span) === 0 || best(span, 2 * span) > UNEVEN * best(span, span)) span *= 2;
  const before = best(span, span);
  if (before === Infinity) return undefined;
  const now = pace(0, span);
  return now >= SLOWER_TIMES * before && now - before >= SLOWER_SECONDS
    ? { before, now }
    : undefined;
}

// Only files that are still empty and that nobody touched for a minute.
const CLEAR_SCRIPT = `
cd "$base/$1/$2" 2>/dev/null || exit 0
while IFS= read -r -d '' name; do
  [ -f "$name" ] && [ ! -s "$name" ] && [ -n "$(find "$name" -mmin +1)" ] && rm -f "$name"
done
exit 0
`;

/**
 * Removes the empty files with which workers reserved frames they never drew. A worker that skips
 * existing files would otherwise leave these frames out again.
 */
export async function clearEmptyFrames(
  run: RemoteRunner,
  machine: GpuMachine,
  input: { workFolder: string; remoteDir: string; names: string[]; signal?: AbortSignal },
): Promise<void> {
  if (input.names.length === 0) return;
  await run(machine, machineScript(machine, CLEAR_SCRIPT, [input.workFolder, input.remoteDir]), {
    input: input.names.map((name) => `./${name}\0`).join(""),
    timeoutMs: LIST_TIMEOUT_MS,
    signal: input.signal,
  });
}
