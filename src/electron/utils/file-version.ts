import { createHash } from "crypto";
import type { Stats } from "fs";
import { open, stat } from "fs/promises";

export type VersionFacts = Pick<Stats, "size" | "mtimeMs" | "dev" | "ino" | "ctimeMs" | "blocks">;

const BLOCK_BYTES = 64 * 1024;
const WHOLE_FILE_LIMIT = 8 * 1024 * 1024;
/** For a large video, at most 1 MiB spread from the first to the last byte. */
const MAX_BLOCKS = 16;
const MAX_REMEMBERED = 5_000;

interface Sample {
  facts: string;
  sample: string;
  complete?: Promise<string | null>;
}

const samples = new Map<string, Sample>();

/**
 * A complete content check can distinguish metadata-only changes from edits.
 * For large videos the sample cannot prove that the bytes in between are
 * unchanged. Include the file identity and change time in that case as well.
 */
export async function fileVersionOf(file: string, stats: VersionFacts): Promise<string> {
  const { size, mtimeMs } = stats;
  const plain = `${size}-${Math.round(mtimeMs)}`;
  const facts = identity(stats);
  const known = samples.get(file);
  const sample = known?.facts === facts ? known.sample : await sampleOf(file, stats, facts);
  samples.delete(file);
  // Offline placeholders must not fall back to a size/date-only decision.
  if (sample === null)
    return `${plain}-m${createHash("sha256").update(facts).digest("hex").slice(0, 16)}`;
  samples.set(file, known?.facts === facts ? known : { facts, sample });
  for (const oldest of samples.keys()) {
    if (samples.size <= MAX_REMEMBERED) break;
    samples.delete(oldest);
  }
  return `${plain}-${sample}`;
}

/** When a large file is reviewed, keep a content check alongside its fast
 * preview key. A tag or a remounted disk can invalidate that key without
 * changing any content. Never do the long read on ordinary list refreshes. */
export async function reviewedVersionOf(
  file: string,
  stats: VersionFacts,
  kept: string | undefined,
  confirm: boolean,
  signal: AbortSignal,
): Promise<string> {
  const quick = await fileVersionOf(file, stats);
  const cached = samples.get(file);
  if (!cached || cached.facts !== identity(stats) || quick.includes("-m")) {
    if (confirm) throw new Error("Wait until the file is available here and review it again.");
    return quick;
  }
  if (stats.size <= WHOLE_FILE_LIMIT) return quick;
  const [previous, digest] = kept?.split("~") ?? [];
  if (kept && digest && previous === quick) return kept;
  const sameSizeAndDate = previous?.startsWith(`${stats.size}-${Math.round(stats.mtimeMs)}-`);
  if (!confirm && (!digest || !sameSizeAndDate)) return quick;
  cached.complete ??= readContents(file, cached.facts, signal);
  const actual = await cached.complete;
  if (actual === null) {
    delete cached.complete;
    if (confirm) throw new Error("The file could not be verified. Look at the new version first.");
    return quick;
  }
  if (kept && sameSizeAndDate && digest === actual) return kept;
  return confirm ? `${quick}~${actual}` : quick;
}

/** The content check belongs to storage. A decision alone never restarts the player. */
export const displayedVersion = (version: string) => version.split("~", 1)[0];

// Only one long read at a time, even if a folder of approved cuts was retagged.
let reading = Promise.resolve();
function readContents(file: string, facts: string, signal: AbortSignal): Promise<string | null> {
  const work = reading
    .then(async () => {
      signal.throwIfAborted();
      const handle = await open(file, "r");
      try {
        if (identity(await handle.stat()) !== facts) return null;
        const hash = createHash("sha256");
        const stream = handle.createReadStream({
          autoClose: false,
          highWaterMark: 1024 * 1024,
          signal,
        });
        for await (const chunk of stream) hash.update(chunk);
        if (identity(await handle.stat()) !== facts || identity(await stat(file)) !== facts)
          return null;
        return hash.digest("hex").slice(0, 16);
      } finally {
        await handle.close();
      }
    })
    .catch(() => null);
  reading = work.then(() => undefined);
  return work;
}

/** Older decisions can name only the size and date. They still require a fresh look. */
export function isSameVersion(kept: string, now: string): boolean {
  return kept === now || (/^\d+-\d+$/.test(kept) && now.startsWith(`${kept}-`));
}

function revision({ ino, size, mtimeMs, ctimeMs }: VersionFacts): string {
  return `${ino}:${size}:${mtimeMs}:${ctimeMs}`;
}

/** Device numbers can change on remount. They scope the in-memory cache only. */
function identity(stats: VersionFacts): string {
  return `${stats.dev}:${revision(stats)}`;
}

/** Null when the contents can't be read, or are not on this computer. */
async function sampleOf(file: string, stats: VersionFacts, facts: string): Promise<string | null> {
  const { size, blocks } = stats;
  // Reading a file that is only in iCloud or OneDrive would fetch all of it.
  if (blocks === 0 && size > 0) return null;
  const handle = await open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const hash = createHash("sha256");
    const block = Buffer.alloc(BLOCK_BYTES);
    const whole = size <= WHOLE_FILE_LIMIT;
    if (!whole) hash.update(revision(stats)).update("\0");
    const count = whole ? Math.ceil(size / BLOCK_BYTES) : MAX_BLOCKS;
    const last = Math.max(0, size - BLOCK_BYTES);
    for (let index = 0; index < count; index += 1) {
      const at = whole ? index * BLOCK_BYTES : Math.round((last * index) / (count - 1));
      const wanted = Math.min(BLOCK_BYTES, size - at);
      const { bytesRead } = await handle.read(block, 0, wanted, at);
      if (bytesRead !== wanted) return null;
      hash.update(block.subarray(0, bytesRead));
    }
    if (identity(await handle.stat()) !== facts || identity(await stat(file)) !== facts)
      return null;
    return hash.digest("hex").slice(0, 16);
  } catch {
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}
