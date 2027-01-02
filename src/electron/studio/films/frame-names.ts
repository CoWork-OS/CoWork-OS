/** Which files in a folder are frames of a film, told from their names alone. */

/** Fewest numbered pictures that make a folder a shot. */
export const MIN_SEQUENCE_FRAMES = 5;

const PICTURE = /^(.*)\.(exr|png|jpe?g|tiff?|webp|dpx)$/i;
/** A longer number is a date or an id and counts nothing. */
const MAX_DIGITS = 8;
/** `0001_y.exr`: a second picture of the same frame, named after the number. */
const PASS_NAME = /^[._-][A-Za-z][A-Za-z0-9 ._-]*$/;
/** What stands before the number of a setting, as in `s0101_v003_beauty` or `spp1024`. */
const SETTING = /(?:^|[^A-Za-z])(?:v|spp|samples?|seed)$/i;
/** `20261229`, as in `0101_beauty_20261229_final`. */
const DATE = /^(?:19|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
/** Names used while a frame is being written: `_0001.exr`, `0001.tmp.exr`, `.0001.png`. */
const TEMPORARY = /^[._~]|(?:^|[._-])(?:tmp|temp|partial)(?:[._-]|$)|\.part(?:[._-]|$)/i;
/** Pictures of data for the edit. They never stand for a finished frame. */
const DATA_PASS =
  /(?:^|[^a-z])(?:z|id|uv|ao|depth|normals?|mist|crypto\w*|masks?|matte|alpha|shadows?|vectors?|motion|albedo|position|noisy|variance|denois\w*)(?:$|[^a-z])/i;
/** A shot title may itself contain a layer name. An explicit picture label
 * immediately before the number disambiguates it, e.g. shadow_road.beauty_0001.
 * A data suffix after the number always wins. */
const PICTURE_LABEL = /(?:^|[ ._-])(?:beauty|combined|rgba?)[ ._-]*$/i;

export interface FrameName {
  prefix: string;
  number: number;
  /** How many digits the number is written with. */
  digits: number;
  /** Empty for the frame itself, `_y` for a second picture of it. */
  suffix: string;
  extension: string;
}

/** Null for a file that is no frame, or one that is still being written under another name. */
export function parseFrameName(name: string): FrameName | null {
  const picture = PICTURE.exec(name);
  if (!picture) return null;
  const [, stem, extension] = picture;
  const found = TEMPORARY.test(stem) ? null : frameNumberIn(stem);
  if (!found) return null;
  const { prefix, digits, suffix } = found;
  return {
    prefix,
    number: Number(digits),
    digits: digits.length,
    suffix,
    extension: extension.toLowerCase(),
  };
}

interface NumberInName {
  prefix: string;
  digits: string;
  suffix: string;
}

/** The number ends a word, as in `s1` or `Image0001`. */
const isInWord = ({ prefix }: NumberInName) => /\p{L}$/u.test(prefix);

/** `0101` in `s1_0101_beauty`: hardly anything but a frame is written like this. */
const isPlainFrame = (number: NumberInName) =>
  number.digits.length >= 3 && !isInWord(number) && !DATE.test(number.digits);

/**
 * Which number of a name is the frame's: the one it ends with, or else one with a name after it.
 * The shot can have a number too, before that of the frame (`s1_beauty_0101_depth`), and so can
 * the layer, after it (`0101_CryptoObject00`).
 */
function frameNumberIn(stem: string): NumberInName | null {
  const numbers = [...stem.matchAll(/\d+/g)].map(({ 0: digits, index }) => ({
    prefix: stem.slice(0, index),
    digits,
    suffix: stem.slice(index + digits.length),
  }));
  const last = numbers.at(-1);
  if (!last) return null;
  const named = frameAmong(
    numbers.filter(({ digits, suffix }) => digits.length <= MAX_DIGITS && PASS_NAME.test(suffix)),
  );
  if (last.suffix !== "") return named ?? null;
  if (named && countsLayers(last, named)) return named;
  return last.digits.length > MAX_DIGITS ? null : last;
}

/** Keep the first frame number of a picture, even with a resolution in its name.
 * A data layer can follow both shot and frame numbers. Prefer the plain number
 * immediately before the layer, as in sh_010_beauty_0101_depth. */
function frameAmong(numbers: readonly NumberInName[]): NumberInName | undefined {
  const [first] = numbers;
  if (!first || !isDataPass(first.suffix)) return first;
  const own = numbers.filter(
    ({ prefix, digits, suffix }) =>
      isDataPass(suffix) && !SETTING.test(prefix) && !DATE.test(digits),
  );
  // The window's type check reaches this file, and knows neither findLast nor toSorted.
  const plain = own.filter(isPlainFrame).at(-1);
  const [longest] = own.sort(
    (a, b) => b.digits.length - a.digits.length || Number(isInWord(a)) - Number(isInWord(b)),
  );
  return plain ?? longest ?? first;
}

/**
 * Whether the number at the end belongs to a data layer and `frame` before it to the frame. Only
 * asked of names that count for no picture either way, so it can't take a frame from a render.
 */
function countsLayers(layer: NumberInName, frame: NumberInName): boolean {
  if (layer.digits.length > 2 || !isPlainFrame(frame)) return false;
  if (!isDataPrefix(layer.prefix) || !isDataPass(frame.suffix)) return false;
  // `0101_mask1` and `0101_CryptoObject00`. Apart from the word it can as well be frame 12 of a
  // mask (`s1_mask_12`), but Cryptomatte numbers its layers like this too (`0101.crypto_01`).
  return isInWord(layer) || (/crypto/i.test(frame.suffix) && frame.digits.length >= 4);
}

export function isDataPass(name: string): boolean {
  return DATA_PASS.test(name);
}

/** Whether what stands before the number says that the pictures hold data. */
const isDataPrefix = (prefix: string) => isDataPass(prefix) && !PICTURE_LABEL.test(prefix);

/** One numbered file. `name` is all that is needed to read it again. */
export interface FrameFile {
  number: number;
  name: string;
}

/** The numbered pictures of one name pattern in a folder. */
export interface FrameSequence<Frame extends FrameFile = FrameFile> {
  prefix: string;
  extension: string;
  digits: number;
  frames: Map<number, Frame>;
}

/** Collects names one by one, so a very large folder never has to be in memory twice. */
export class SequenceCollector {
  private readonly sequences = new Map<
    string,
    FrameSequence & { rank: Map<number, { suffix: string; digits: number }> }
  >();

  add(name: string): boolean {
    const frame = parseFrameName(name);
    if (!frame) return false;
    // A frame of which only a second picture was drawn, such as the wipe between two looks,
    // counts as that frame. A depth or mask picture does not.
    // Keep side files available for copying, even if they outnumber the pictures.
    if (isDataPass(frame.suffix) || isDataPrefix(frame.prefix)) return true;
    const key = `${frame.extension}\0${frame.prefix}`;
    let sequence = this.sequences.get(key);
    if (!sequence) {
      sequence = {
        prefix: frame.prefix,
        extension: frame.extension,
        digits: frame.digits,
        frames: new Map(),
        rank: new Map(),
      };
      this.sequences.set(key, sequence);
    }
    const known = sequence.rank.get(frame.number);
    if (!known || comesBefore(frame, known)) {
      sequence.frames.set(frame.number, { number: frame.number, name });
      sequence.rank.set(frame.number, { suffix: frame.suffix, digits: frame.digits });
    }
    sequence.digits = Math.max(sequence.digits, frame.digits);
    return true;
  }

  /** Largest first, then the plainer name. */
  all(): FrameSequence[] {
    return [...this.sequences.values()]
      .map(({ prefix, extension, digits, frames }) => ({ prefix, extension, digits, frames }))
      .sort((a, b) => b.frames.size - a.frames.size || compareNames(a, b));
  }
}

function comesBefore(
  a: { suffix: string; digits: number },
  b: { suffix: string; digits: number },
): boolean {
  if (!a.suffix !== !b.suffix) return !a.suffix;
  // The order of names in a folder differs between file systems; the choice must not.
  if (a.suffix !== b.suffix) return a.suffix < b.suffix;
  return a.digits > b.digits;
}

function compareNames(a: FrameSequence, b: FrameSequence): number {
  return (
    a.prefix.length - b.prefix.length ||
    (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0) ||
    (a.extension < b.extension ? -1 : 1)
  );
}

/**
 * The sequence with the most frames in the range, or the largest one without a range. An empty
 * file only claims a frame: it decides between sequences with as many finished ones, and no more.
 */
export function mainSequence<Frame extends FrameFile>(
  sequences: ReadonlyArray<FrameSequence<Frame>>,
  range?: { start: number; end: number },
  isFinished: (frame: Frame) => boolean = () => true,
): FrameSequence<Frame> | null {
  if (!range) return sequences[0] ?? null;
  let best: FrameSequence<Frame> | null = null;
  let most = { finished: 0, files: 0 };
  for (const sequence of sequences) {
    if (sequence.frames.size <= most.finished) continue;
    let files = 0;
    let finished = 0;
    for (const frame of sequence.frames.values()) {
      if (frame.number < range.start || frame.number > range.end) continue;
      files += 1;
      if (isFinished(frame)) finished += 1;
    }
    if (finished > most.finished || (finished === most.finished && files > most.files)) {
      best = sequence;
      most = { finished, files };
    }
  }
  return best;
}

/** File types for the edit, for the eye, and for a quick look. */
const typeRank = (extension: string) =>
  /^(?:exr|dpx|tiff?)$/.test(extension) ? 2 : extension === "png" ? 1 : 0;

/** The same names with another ending. */
const otherTypes = <Frame extends FrameFile>(
  sequences: ReadonlyArray<FrameSequence<Frame>>,
  main: FrameSequence<Frame>,
) => sequences.filter((sequence) => sequence !== main && sequence.prefix === main.prefix);

/** Undefined for a frame that has no such time. */
type TimeOf<Frame> = (frame: Frame) => number | undefined;

/**
 * The sequence that a job draws. A shot that is drawn again in another file type leaves two
 * sequences of the same names in its folder, and until the new one is whole the old one has more
 * frames. What was written during the job tells them apart. A job that writes a preview of each
 * frame as well is counted by the better file type.
 */
export function sequenceOfJob<Frame extends FrameFile>(
  sequences: ReadonlyArray<FrameSequence<Frame>>,
  range: { start: number; end: number },
  /**
   * Its workers can write until `lateUntil`, a moment after the command is over. What is written
   * from `next` on can be the work of the next job in the folder.
   */
  job: { from: number; until: number; lateUntil?: number; next?: number; interrupted?: boolean },
  finishedAt: TimeOf<Frame>,
  /** For the empty files with which workers claim frames. */
  reservedAt: TimeOf<Frame> = () => undefined,
): FrameSequence<Frame> | null {
  const main = mainSequence(sequences, range);
  if (!main) return null;
  const alike = [main, ...otherTypes(sequences, main)];
  const writtenUntil = (until: number, timeOf: TimeOf<Frame>) => {
    const [counted, ...rest] = alike.map((sequence) => ({
      sequence,
      count: timesOf(sequence, range, timeOf).filter((at) => at >= job.from && at <= until).length,
      rank: typeRank(sequence.extension),
    }));
    const others = rest.filter(({ count, rank }) =>
      // The previews can go over an old draft of their own type and be as many as the frames.
      rank > counted.rank
        ? count > 0 && count * 2 >= counted.count
        : count > counted.count && (counted.count === 0 || rank === counted.rank),
    );
    const most = Math.max(0, ...others.map(({ count }) => count));
    const [drawn] = others
      .filter(({ count }) => count * 2 >= most)
      .sort((a, b) => b.rank - a.rank || b.count - a.count);
    return drawn?.sequence ?? (counted.count > 0 ? main : undefined);
  };
  const beforeNext =
    (timeOf: TimeOf<Frame>): TimeOf<Frame> =>
    (frame) => {
      const at = timeOf(frame);
      return at !== undefined && at < (job.next ?? Infinity) ? at : undefined;
    };
  const finished = beforeNext(finishedAt);
  const reserved = beforeNext(reservedAt);
  // What it wrote before its end decides alone: soon after it the next job may write here too.
  // Later files only matter for a command that started workers and was over before they drew.
  // A job that claimed frames and finished none is told by those: an older render must not pass
  // for its work.
  const completed = writtenUntil(job.until, finishedAt);
  const claimed = !completed || job.interrupted ? writtenUntil(job.until, reserved) : undefined;
  // A worker of an older render may finish the last preview while a new
  // render fails with only empty EXRs. Do not verify the older sequence.
  if (
    job.interrupted &&
    completed &&
    claimed &&
    typeRank(claimed.extension) > typeRank(completed.extension) &&
    timesOf(completed, range, finishedAt).some((at) => at < job.from)
  ) {
    return claimed;
  }
  const own =
    completed ??
    claimed ??
    writtenUntil(job.lateUntil ?? job.until, finished) ??
    writtenUntil(job.lateUntil ?? job.until, reserved) ??
    writtenUntil(Infinity, finished) ??
    writtenUntil(Infinity, reserved);
  if (own) return own;
  // It wrote nothing: it found all frames there, or failed before its first one. The newest
  // render is the one it was to go on with, and must not pass for whole because of an older one.
  const before = mainSequence(alike, range, (frame) => finished(frame) !== undefined) ?? main;
  const writtenAt: TimeOf<Frame> = (frame) => finished(frame) ?? reserved(frame);
  return newerFrames(alike, before, range, finished, writtenAt)?.sequence ?? before;
}

const timesOf = <Frame extends FrameFile>(
  sequence: FrameSequence<Frame>,
  range: { start: number; end: number },
  timeOf: TimeOf<Frame>,
) =>
  [...sequence.frames.values()]
    .filter(({ number }) => number >= range.start && number <= range.end)
    .map(timeOf)
    .filter((at) => at !== undefined);

/**
 * A newer render of the same names in an equal or better file type. Frames in a lesser file type
 * are taken for previews.
 */
function newerFrames<Frame extends FrameFile>(
  sequences: ReadonlyArray<FrameSequence<Frame>>,
  main: FrameSequence<Frame>,
  range: { start: number; end: number },
  finishedAt: TimeOf<Frame>,
  /** What counts for the newer one, if not only its finished frames. */
  writtenAt: TimeOf<Frame> = finishedAt,
): { sequence: FrameSequence<Frame>; frames: number; counted: number } | undefined {
  const others = otherTypes(sequences, main).filter(
    ({ extension }) => typeRank(extension) >= typeRank(main.extension),
  );
  if (others.length === 0) return undefined;
  const counted = timesOf(main, range, finishedAt).sort((a, b) => a - b);
  // One old frame that was drawn again must not make the whole old render look new.
  const over = counted[Math.ceil(0.9 * (counted.length - 1))];
  if (over === undefined) return undefined;
  const [newer] = others
    .map((sequence) => ({ sequence, times: timesOf(sequence, range, writtenAt) }))
    .filter(({ times }) => times.filter((at) => at > over).length * 2 > times.length)
    .sort((a, b) => b.times.length - a.times.length);
  return newer && { sequence: newer.sequence, frames: newer.times.length, counted: counted.length };
}

/**
 * The sequence that counts for a shot: the one with the most frames, or a newer render as soon as
 * it has as many. One with fewer can be a render that has begun or a trial. The folder alone does
 * not tell, so it is only named.
 */
export function sequenceOfShot<Frame extends FrameFile>(
  sequences: ReadonlyArray<FrameSequence<Frame>>,
  range: { start: number; end: number },
  finishedAt: TimeOf<Frame>,
): {
  sequence: FrameSequence<Frame> | null;
  uncounted?: { extension: string; frames: number };
} {
  const main = mainSequence(sequences, range, (frame) => finishedAt(frame) !== undefined);
  const newer = main && newerFrames(sequences, main, range, finishedAt);
  if (!newer) return { sequence: main };
  if (newer.frames >= newer.counted) return { sequence: newer.sequence };
  return {
    sequence: main,
    uncounted: { extension: newer.sequence.extension, frames: newer.frames },
  };
}

/**
 * Whether the pictures look like a render and not like a few numbered stills (`v1.jpg` to
 * `v5.jpg`): three or more digits, or many pictures without large holes.
 */
export function isSequence(sequence: FrameSequence): boolean {
  const count = sequence.frames.size;
  if (count < MIN_SEQUENCE_FRAMES) return false;
  if (sequence.digits >= 3) return true;
  const { first, last } = sequenceRange(sequence);
  return count >= 10 && count * 2 >= last - first + 1;
}

export function sequenceRange(sequence: FrameSequence): { first: number; last: number } {
  let first = Number.POSITIVE_INFINITY;
  let last = 0;
  for (const number of sequence.frames.keys()) {
    if (number < first) first = number;
    if (number > last) last = number;
  }
  return { first: Number.isFinite(first) ? first : 0, last };
}
