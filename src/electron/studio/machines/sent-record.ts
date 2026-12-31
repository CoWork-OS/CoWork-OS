/**
 * What was the same here and on a machine when files were last copied, by checksum. It tells on
 * which side a file changed since. Render jobs and agents on servers copy to the same folders, so
 * they share one record per folder, and copies of one folder go one after another.
 */
import { createHash, randomUUID } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";
import { z } from "zod";
import { portable, type RemoteFolder } from "./remote-files";

const sumsSchema = z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/));
/** Checksums by path, relative to the folder, in the `portable` form. */
export type SentSums = Record<string, string>;

const queues = new Map<string, Promise<unknown>>();

export async function withSentRecord<T>(
  dataDir: string,
  place: { filmId: string; machineId: string } & Required<RemoteFolder>,
  work: (record: SentSums) => Promise<T>,
): Promise<T> {
  const key = createHash("sha256")
    .update(JSON.stringify([place.filmId, place.machineId, place.relativeTo, place.folder]))
    .digest("hex")
    .slice(0, 32);
  const file = path.join(dataDir, "server-files", `${key}.json`);
  const before = queues.get(file) ?? Promise.resolve();
  const mine = before
    .catch(() => undefined)
    .then(async () => {
      const record = await readSums(file);
      const old = JSON.stringify(record);
      try {
        return await work(record);
      } finally {
        // Also after an error: what was found to be the same stays true.
        if (JSON.stringify(record) !== old) await writeSums(file, record);
      }
    });
  queues.set(file, mine);
  try {
    return await mine;
  } finally {
    if (queues.get(file) === mine) queues.delete(file);
  }
}

async function readSums(file: string): Promise<SentSums> {
  try {
    return byPortableName(sumsSchema.parse(JSON.parse(await fs.readFile(file, "utf8"))));
  } catch {
    // Without the record both sides count as changed, which only means more questions.
    return {};
  }
}

/**
 * Older records also hold names in the form in which they were chosen or found. Where two forms of
 * a name disagree, nobody knows any more which copy was the last one, so neither is kept.
 */
function byPortableName(sums: SentSums): SentSums {
  const found = new Map<string, string | null>();
  for (const [name, sum] of Object.entries(sums)) {
    const key = portable(name);
    const other = found.get(key);
    found.set(key, other === undefined || other === sum ? sum : null);
  }
  const record: SentSums = {};
  for (const [name, sum] of found) if (sum !== null) record[name] = sum;
  return record;
}

async function writeSums(file: string, sums: SentSums): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const draft = `${file}.${randomUUID()}.new`;
  await fs.writeFile(draft, JSON.stringify(sums), { mode: 0o600 });
  await fs.rename(draft, file);
}
