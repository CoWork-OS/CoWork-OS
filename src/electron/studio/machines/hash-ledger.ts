/**
 * Remembers the checksums of a shot's frames on both sides, so that looking again at 5,000 frames
 * of 100 MB costs a list of names and not hours of reading. A sum counts only while the file's
 * size and file version match the ones it was made for.
 */
import { createHash, randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { z } from "zod";
import { createLogger } from "../../utils/logger";

const log = createLogger("StudioFrames");
const KEEP_MS = 60 * 24 * 60 * 60_000;

interface KnownSum {
  bytes: number;
  /** The file identity and change times on its own side. */
  stamp: string;
  sha256: string;
}

export type LedgerSide = "here" | "there";

const sideSchema = z.record(
  z.string().max(1_000),
  z.tuple([
    z.number().int().nonnegative(),
    z.string().max(128),
    z.string().regex(/^[0-9a-f]{64}$/),
  ]),
);
const fileSchema = z.object({ here: sideSchema, there: sideSchema });

export class HashLedger {
  private constructor(
    private readonly file: string,
    private readonly sums: Record<LedgerSide, Map<string, KnownSum>>,
  ) {}

  /** One ledger per pair of folders, whichever job writes to them. */
  static async open(directory: string, pair: readonly string[]): Promise<HashLedger> {
    const name = createHash("sha256").update(JSON.stringify(pair)).digest("hex").slice(0, 32);
    const file = path.join(directory, `${name}.json`);
    const sums = { here: new Map<string, KnownSum>(), there: new Map<string, KnownSum>() };
    try {
      const stored = fileSchema.parse(JSON.parse(await fs.promises.readFile(file, "utf8")));
      for (const side of ["here", "there"] as const) {
        for (const [key, [bytes, stamp, sha256]] of Object.entries(stored[side])) {
          sums[side].set(key, { bytes, stamp, sha256 });
        }
      }
    } catch (error) {
      // Without it everything is read again, which is slow and still right.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn("Unreadable sums:", error);
    }
    return new HashLedger(file, sums);
  }

  get(side: LedgerSide, name: string, bytes: number, stamp: string): string | undefined {
    const known = this.sums[side].get(name);
    return known && known.bytes === bytes && known.stamp === stamp ? known.sha256 : undefined;
  }

  set(side: LedgerSide, name: string, sum: KnownSum): void {
    this.sums[side].set(name, sum);
  }

  async save(): Promise<void> {
    const side = (sums: Map<string, KnownSum>) =>
      Object.fromEntries(
        [...sums].map(([name, { bytes, stamp, sha256 }]) => [name, [bytes, stamp, sha256]]),
      );
    const text = JSON.stringify({ here: side(this.sums.here), there: side(this.sums.there) });
    const partial = `${this.file}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      await fs.promises.writeFile(partial, text, { mode: 0o600 });
      await fs.promises.rename(partial, this.file);
    } catch (error) {
      log.warn("Could not keep the sums of a shot:", error);
      await fs.promises.rm(partial, { force: true }).catch(() => undefined);
    }
  }

  static async removeOld(directory: string, now: number): Promise<void> {
    const names = await fs.promises.readdir(directory).catch(() => [] as string[]);
    for (const name of names) {
      const file = path.join(directory, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      if (stat?.isFile() && now - stat.mtimeMs > KEEP_MS) {
        await fs.promises.rm(file, { force: true }).catch(() => undefined);
      }
    }
  }
}
