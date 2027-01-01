/**
 * Downloads one pinned file: it continues where it stopped, also after a restart, and the file
 * only gets its final name once its size and SHA-256 are the expected ones.
 */
import { createHash, type Hash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export interface PinnedFile {
  url: string;
  sizeBytes: number;
  sha256: string;
}

export type DownloadFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal },
) => Promise<Response>;

export interface DownloadOptions {
  signal: AbortSignal;
  onProgress?: (downloadedBytes: number) => void;
  /** The whole file is here and its checksum is being compared. */
  onChecking?: () => void;
  fetch?: DownloadFetch;
  /** Waits before another try; replaced in tests. */
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** The file that arrived is not the one that was reviewed. */
export class ChecksumError extends Error {
  constructor() {
    super("The downloaded file is not the expected one, so CoWork OS deleted it. Try again.");
    this.name = "ChecksumError";
  }
}

const TRIES_WITHOUT_PROGRESS = 5;
/** A connection that sends nothing for this long is given up and opened again. */
const STALL_MS = 60_000;

export const partOf = (target: string) => `${target}.part`;

export async function sizeOf(file: string): Promise<number> {
  try {
    return (await fs.promises.stat(file)).size;
  } catch {
    return 0;
  }
}

function defaultWait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
  });
}

async function hashFile(file: string, hash: Hash, signal: AbortSignal): Promise<void> {
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024, signal })) {
    hash.update(chunk as Buffer);
  }
}

/** One connection, from `from` on. Resolves with the bytes on disk when it ends. */
async function receive(
  file: PinnedFile,
  part: string,
  from: number,
  options: DownloadOptions,
): Promise<number> {
  const stalled = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stalled.abort(new Error("The connection stalled.")), STALL_MS);
  };
  const signal = AbortSignal.any([options.signal, stalled.signal]);
  alive();
  try {
    const response = await (options.fetch ?? fetch)(file.url, {
      headers: from > 0 ? { Range: `bytes=${from}-` } : {},
      signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`The download server answered with an error (${response.status}).`);
    }
    // A server that ignores the range sends the whole file again.
    const start = response.status === 206 ? from : 0;
    const range = response.headers.get("content-range");
    if (response.status === 206 && !range?.startsWith(`bytes ${from}-`)) {
      await response.body.cancel().catch(() => undefined);
      throw new Error("The download server sent another part of the file than asked for.");
    }
    const handle = await fs.promises.open(part, start > 0 ? "r+" : "w");
    let position = start;
    try {
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        alive();
        if (position + value.byteLength > file.sizeBytes) {
          await reader.cancel().catch(() => undefined);
          throw new ChecksumError();
        }
        await handle.write(value, 0, value.byteLength, position);
        position += value.byteLength;
        options.onProgress?.(position);
      }
    } finally {
      await handle.close();
    }
    return position;
  } finally {
    clearTimeout(timer);
  }
}

/** Returns once `target` is the pinned file. Aborting keeps what has arrived for the next call. */
export async function downloadPinnedFile(
  file: PinnedFile,
  target: string,
  options: DownloadOptions,
): Promise<void> {
  if (new URL(file.url).protocol !== "https:") throw new Error("Only https downloads are allowed.");
  const part = partOf(target);
  await fs.promises.mkdir(path.dirname(target), { recursive: true });

  let have = await sizeOf(part);
  if (have > file.sizeBytes) {
    await fs.promises.rm(part, { force: true });
    have = 0;
  }
  options.onProgress?.(have);

  let failures = 0;
  while (have < file.sizeBytes) {
    options.signal.throwIfAborted();
    try {
      const end = await receive(file, part, have, options);
      if (end <= have) throw new Error("The download server sent nothing.");
      have = end;
      failures = 0;
    } catch (error) {
      options.signal.throwIfAborted();
      if (error instanceof ChecksumError) {
        await fs.promises.rm(part, { force: true });
        throw error;
      }
      // A full disk is not a problem of the connection.
      if ((error as NodeJS.ErrnoException).code === "ENOSPC") {
        throw new Error("The disk is full. Free some space, then resume.");
      }
      const now = await sizeOf(part);
      failures = now > have ? 1 : failures + 1;
      have = now;
      if (failures >= TRIES_WITHOUT_PROGRESS) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new Error(`The download stopped. Resume to go on from here. (${reason})`);
      }
      await (options.wait ?? defaultWait)(1_000 * 2 ** (failures - 1), options.signal);
    }
  }

  options.onChecking?.();
  const hash = createHash("sha256");
  await hashFile(part, hash, options.signal);
  if (hash.digest("hex") !== file.sha256) {
    await fs.promises.rm(part, { force: true });
    throw new ChecksumError();
  }
  await fs.promises.rename(part, target);
}
