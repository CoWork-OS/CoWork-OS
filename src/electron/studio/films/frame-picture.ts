/**
 * Small pictures of frames. The app shows PNG, JPEG and WebP by itself; OpenEXR, TIFF and DPX
 * need ffmpeg. Each picture is made once and kept in the Studio's own folder.
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { Readable } from "node:stream";
import { createLogger } from "../../utils/logger";
import { Slots } from "./frame-scan";

const logger = createLogger("StudioPictures");

const FFMPEG_TIMEOUT_MS = 20_000;
const THUMBNAIL_TIMEOUT_MS = 10_000;
const MAX_PICTURE_BYTES = 16 * 1024 * 1024;
const MAX_CACHE_BYTES = 400 * 1024 * 1024;
/** The cache is measured again after this much was added to it. */
const PRUNE_AFTER_BYTES = 20 * 1024 * 1024;
const LEFTOVER_AFTER_MS = 60 * 60_000;
const MIN_WIDTH = 32;
const MAX_WIDTH = 2_560;
const AT_ONCE = 2;
const MAX_REMEMBERED_FAILURES = 500;

const SHOWN_BY_APP = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const NEEDS_FFMPEG = new Map([
  [".exr", "OpenEXR"],
  [".tif", "TIFF"],
  [".tiff", "TIFF"],
  [".dpx", "DPX"],
]);

const VIDEOS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv"]);

export type FramePicture = { dataUrl: string } | { problem: string };

/** The parts of a child process that are used here. */
export interface PictureProcess {
  readonly pid?: number;
  readonly stdout: Readable;
  readonly stderr: Readable;
  on(event: "error", listener: (error: Error) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
  kill(signal: NodeJS.Signals): boolean;
}

export type SpawnPictureProcess = (command: string, args: string[]) => PictureProcess;

const spawnQuietly: SpawnPictureProcess = (command, args) => {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  try {
    // A picture for the page must not slow down a render on the same computer.
    if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
  } catch {
    // It already ended, or the system does not allow it.
  }
  return child;
};

export interface FramePicturesDeps {
  dir: string;
  now: () => number;
  /** A JPEG or PNG of a picture file, or null when the system cannot make one. */
  imageThumbnail: (path: string, width: number) => Promise<Buffer | null>;
  findProgram: (name: string) => Promise<string | null>;
  spawn?: SpawnPictureProcess;
  maxCacheBytes?: number;
}

export class FramePictures {
  private readonly slots = new Slots(AT_ONCE);
  private readonly running = new Map<string, Promise<FramePicture>>();
  private readonly failures = new Map<string, string>();
  private readonly closing = new AbortController();
  private unmeasuredBytes = PRUNE_AFTER_BYTES;
  private pruning: Promise<void> | null = null;

  constructor(private readonly deps: FramePicturesDeps) {}

  /** `file` was checked by the caller; it is never written to. */
  async get(file: string, width: number): Promise<FramePicture> {
    const extension = path.extname(file).toLowerCase();
    const known = SHOWN_BY_APP.has(extension) || NEEDS_FFMPEG.has(extension);
    if (!known && !VIDEOS.has(extension)) {
      return { problem: "CoWork OS can't show this kind of picture." };
    }
    let stats: { size: number; mtimeMs: number; isFile(): boolean };
    try {
      stats = await fs.stat(file);
    } catch {
      return { problem: "This picture is not there anymore." };
    }
    if (!stats.isFile()) return { problem: "This is not a picture." };
    if (stats.size === 0) return { problem: "This frame is still empty." };

    const wanted = Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width || MIN_WIDTH)));
    const key = createHash("sha256")
      .update(`${file}\0${stats.mtimeMs}\0${stats.size}\0${wanted}`)
      .digest("hex");
    const running = this.running.get(key);
    if (running) return running;
    const picture = this.load(file, extension, wanted, key).finally(() => this.running.delete(key));
    this.running.set(key, picture);
    return picture;
  }

  /** Ends running converters and waits for them. */
  async close(): Promise<void> {
    this.closing.abort();
    await Promise.allSettled([...this.running.values(), this.pruning]);
  }

  private async load(
    file: string,
    extension: string,
    width: number,
    key: string,
  ): Promise<FramePicture> {
    const kept = path.join(this.deps.dir, `${key}.jpg`);
    const known = await fs.readFile(kept).catch(() => null);
    if (known && known.length > 0) return asDataUrl(known);
    const failure = this.failures.get(key);
    if (failure) return { problem: failure };

    return this.slots.run(async () => {
      if (this.closing.signal.aborted) return { problem: "CoWork OS is closing." };
      if (VIDEOS.has(extension)) return this.ofVideo(file, width, key, kept);
      let made: Buffer | null = null;
      if (SHOWN_BY_APP.has(extension)) made = await this.thumbnail(file, width);
      if (!made) {
        const ffmpeg = await this.deps.findProgram("ffmpeg");
        const kind = NEEDS_FFMPEG.get(extension);
        if (!ffmpeg) {
          // Not remembered: the person may install it now.
          return {
            problem: kind
              ? `Install ffmpeg to see ${kind} frames.`
              : "This picture could not be read.",
          };
        }
        try {
          made = await this.convert(ffmpeg, file, extension, width);
        } catch (error) {
          if (!this.closing.signal.aborted) {
            logger.debug("ffmpeg did not get to a frame:", error);
            // Not remembered: a render that takes every core says nothing about the file.
            return { problem: "The computer is busy with something else. Try this frame again." };
          }
        }
      }
      if (this.closing.signal.aborted) return { problem: "CoWork OS is closing." };
      if (!made) return this.fail(key);
      await this.store(kept, made);
      return asDataUrl(made);
    });
  }

  /** The same file with the same date will not become readable, so it is not tried again. */
  private fail(key: string): FramePicture {
    const problem = "This picture could not be read. It may be damaged or not finished yet.";
    this.failures.set(key, problem);
    for (const oldest of this.failures.keys()) {
      if (this.failures.size <= MAX_REMEMBERED_FAILURES) break;
      this.failures.delete(oldest);
    }
    return { problem };
  }

  private async ofVideo(
    file: string,
    width: number,
    key: string,
    kept: string,
  ): Promise<FramePicture> {
    const ffmpeg = await this.deps.findProgram("ffmpeg");
    let made: Buffer | null = null;
    let unreadable = false;
    if (ffmpeg) {
      try {
        made = await this.run(ffmpeg, videoArgs(file, width));
      } catch (error) {
        unreadable = error instanceof UnreadablePictureError;
        logger.debug("ffmpeg could not read a video:", error);
      }
    }
    // The system shows the first frame, which is black in a video that fades in.
    if (!made?.length && !this.closing.signal.aborted) made = await this.thumbnail(file, width);
    if (this.closing.signal.aborted) return { problem: "CoWork OS is closing." };
    if (made?.length) {
      await this.store(kept, made);
      return asDataUrl(made);
    }
    if (unreadable) return this.fail(key);
    // Not remembered: ffmpeg may be installed now, or be less busy.
    return { problem: "There is no picture of this video. Installing ffmpeg can help." };
  }

  private async thumbnail(file: string, width: number): Promise<Buffer | null> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const made = await Promise.race([
        this.deps.imageThumbnail(file, width),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), THUMBNAIL_TIMEOUT_MS);
        }),
      ]);
      return made && made.length > 0 && made.length <= MAX_PICTURE_BYTES ? made : null;
    } catch (error) {
      logger.debug("The system could not make a small picture:", error);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Null when ffmpeg read the file and found no picture; throws when it could not work. */
  private async convert(
    ffmpeg: string,
    file: string,
    extension: string,
    width: number,
  ): Promise<Buffer | null> {
    for (const args of pictureArgs(file, extension, width)) {
      try {
        const made = await this.run(ffmpeg, args);
        if (made.length > 0) return made;
      } catch (error) {
        if (this.closing.signal.aborted || !(error instanceof UnreadablePictureError)) throw error;
        logger.debug("ffmpeg could not read a frame:", error);
      }
    }
    return null;
  }

  private run(command: string, args: string[]): Promise<Buffer> {
    const start = this.deps.spawn ?? spawnQuietly;
    const { signal } = this.closing;
    return new Promise((resolve, reject) => {
      const child = start(command, args);
      const parts: Buffer[] = [];
      let bytes = 0;
      let message = "";
      let problem: Error | null = null;
      const stop = (error: Error) => {
        problem ??= error;
        child.kill("SIGKILL");
      };
      const onAbort = () => stop(new Error("CoWork OS is closing."));
      const timer = setTimeout(() => stop(new Error("ffmpeg took too long.")), FFMPEG_TIMEOUT_MS);
      signal.addEventListener("abort", onAbort, { once: true });
      const settle = (finish: () => void) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", onAbort);
        finish();
      };
      child.stdout.on("data", (part: Buffer) => {
        bytes += part.length;
        if (bytes > MAX_PICTURE_BYTES)
          stop(new UnreadablePictureError("The picture is too large."));
        else parts.push(part);
      });
      child.stderr.on("data", (part: Buffer) => {
        if (message.length < 2_000) message += part.toString("utf8").slice(0, 2_000);
      });
      child.on("error", (error) => settle(() => reject(error)));
      child.on("close", (code) =>
        settle(() => {
          if (problem) reject(problem);
          else if (code === null) reject(new Error("ffmpeg was ended by the system."));
          else if (code !== 0) {
            reject(new UnreadablePictureError(message.trim() || `ffmpeg ended with ${code}.`));
          } else resolve(Buffer.concat(parts));
        }),
      );
    });
  }

  private async store(kept: string, picture: Buffer): Promise<void> {
    const part = `${kept}.${process.pid}.part`;
    try {
      await fs.mkdir(this.deps.dir, { recursive: true });
      await fs.writeFile(part, picture);
      await fs.rename(part, kept);
    } catch (error) {
      // The picture can still be shown; it is only made again next time.
      logger.warn("A small picture could not be kept:", error);
      await fs.rm(part, { force: true }).catch(() => undefined);
      return;
    }
    this.unmeasuredBytes += picture.length;
    if (this.unmeasuredBytes >= PRUNE_AFTER_BYTES && !this.pruning) {
      this.unmeasuredBytes = 0;
      this.pruning = this.prune()
        .catch((error) => logger.warn("Old small pictures could not be removed:", error))
        .finally(() => {
          this.pruning = null;
        });
    }
  }

  /** Removes the oldest pictures above the limit, and files a crash left half written. */
  private async prune(): Promise<void> {
    const limit = this.deps.maxCacheBytes ?? MAX_CACHE_BYTES;
    const now = this.deps.now();
    const kept: Array<{ file: string; size: number; at: number }> = [];
    let total = 0;
    for await (const entry of await fs.opendir(this.deps.dir, { bufferSize: 256 })) {
      if (this.closing.signal.aborted) return;
      const file = path.join(this.deps.dir, entry.name);
      const stats = await fs.lstat(file).catch(() => null);
      if (!stats?.isFile()) continue;
      if (entry.name.endsWith(".part")) {
        if (now - stats.mtimeMs > LEFTOVER_AFTER_MS) await fs.rm(file, { force: true });
      } else if (/^[0-9a-f]{64}\.jpg$/.test(entry.name)) {
        kept.push({ file, size: stats.size, at: stats.mtimeMs });
        total += stats.size;
      }
    }
    if (total <= limit) return;
    kept.sort((a, b) => a.at - b.at);
    for (const { file, size } of kept) {
      if (total <= limit * 0.9 || this.closing.signal.aborted) return;
      await fs.rm(file, { force: true });
      total -= size;
    }
  }
}

/** ffmpeg looked at the file and could not make a picture of it. */
class UnreadablePictureError extends Error {}

const SRGB =
  "(if(lte(val/maxval,0.0031308),12.92*val/maxval,1.055*pow(val/maxval,1/2.4)-0.055))*maxval";

/** Ways to read the file with ffmpeg, tried in turn. Each prints one JPEG. */
export function pictureArgs(file: string, extension: string, width: number): string[][] {
  const scale = `scale=w='min(${width},iw)':h=-2`;
  const command = (input: string[], filter: string) => [
    "-v",
    "error",
    "-nostdin",
    "-threads",
    "2",
    ...input,
    // Without a pattern, a percent sign in the name of a folder stays a percent sign.
    "-f",
    "image2",
    "-pattern_type",
    "none",
    "-i",
    file,
    "-frames:v",
    "1",
    "-vf",
    filter,
    "-c:v",
    "mjpeg",
    "-q:v",
    "4",
    "-f",
    "image2pipe",
    "pipe:1",
  ];
  if (extension !== ".exr") return [command([], scale)];
  // OpenEXR holds linear light. The curve is applied here and not with the decoder's own option,
  // which newer versions of ffmpeg no longer have.
  const curve = `${scale},format=gbrp16le,lutrgb=r='${SRGB}':g='${SRGB}':b='${SRGB}'`;
  return [
    command([], curve),
    // Blender's multilayer files have no picture without the name of a layer.
    command(["-layer", "ViewLayer.Combined"], curve),
  ];
}

/** The frame most like the others of the first three seconds, so not one that is still black. */
function videoArgs(file: string, width: number): string[] {
  const filter = `scale=w='min(${width},iw)':h=-2,thumbnail=72`;
  const output = ["-frames:v", "1", "-vf", filter, "-c:v", "mjpeg", "-q:v", "4"];
  return [
    ...["-v", "error", "-nostdin", "-threads", "2", "-i", file],
    ...output,
    ...["-f", "image2pipe", "pipe:1"],
  ];
}

function asDataUrl(picture: Buffer): FramePicture {
  const type = picture[0] === 0x89 && picture[1] === 0x50 ? "image/png" : "image/jpeg";
  return { dataUrl: `data:${type};base64,${picture.toString("base64")}` };
}
