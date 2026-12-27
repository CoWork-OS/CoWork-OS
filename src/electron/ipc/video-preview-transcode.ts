import { execFile } from "child_process";
import { createHash } from "crypto";
import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { promisify } from "util";

export const VIDEO_PREVIEW_CACHE_DIR = path.join(os.tmpdir(), "cowork-video-preview-cache");
const PROBE_TIMEOUT_MS = 60_000;
// ProRes and other editing formats run to gigabytes for a short clip.
const CONVERT_TIMEOUT_MS = 10 * 60_000;
// A larger H.265 file is played as it is: most Macs can, and a copy would take long.
const MAX_OPTIONAL_COPY_SIZE = 64 * 1024 * 1024;

/** An MP4 copy with sound, at most 1920 wide. `keepPicture` copies an H.264 picture unchanged. */
export function buildVideoPreviewTranscodeArgs(
  inputPath: string,
  outputPath: string,
  { keepPicture = false }: { keepPicture?: boolean } = {},
): string[] {
  const picture = keepPicture
    ? ["-c:v", "copy"]
    : [
        "-vf",
        "scale=w='trunc(min(1920,iw)/2)*2':h=-2",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "21",
        "-pix_fmt",
        "yuv420p",
      ];
  return [
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    // The question mark lets a silent video through.
    "-map",
    "0:a:0?",
    ...picture,
    "-c:a",
    "aac",
    "-ac",
    "2",
    "-movflags",
    "+faststart",
    outputPath,
  ];
}

/** macOS's own converter, for a Mac without ffmpeg. */
export function buildMacVideoPreviewArgs(inputPath: string, outputPath: string): string[] {
  return [
    "--preset",
    "Preset1920x1080",
    "--source",
    inputPath,
    "--output",
    outputPath,
    "--replace",
  ];
}

export function buildVideoPreviewProbeArgs(inputPath: string): string[] {
  return [
    "-v",
    "error",
    "-show_entries",
    "stream=codec_type,codec_name,pix_fmt",
    "-of",
    "json",
    inputPath,
  ];
}

// H.265 is left out: whether the app can play it depends on the computer.
const PLAYABLE_VIDEO_CODECS = new Set(["h264", "vp8", "vp9", "av1"]);
const PLAYABLE_PIXEL_FORMATS = new Set(["yuv420p", "yuvj420p"]);
const PLAYABLE_AUDIO_CODECS = new Set(["aac", "mp3", "opus", "vorbis", "flac"]);

type ProbedStream = { codec_type?: string; codec_name?: string; pix_fmt?: string };

function parseStreams(probeOutput: string): ProbedStream[] {
  try {
    const streams = JSON.parse(probeOutput)?.streams;
    return Array.isArray(streams) ? streams : [];
  } catch {
    return [];
  }
}

const pictureOf = (streams: ProbedStream[]) =>
  streams.find((stream) => stream.codec_type === "video");

const canPlayPicture = (video: ProbedStream | undefined) =>
  PLAYABLE_VIDEO_CODECS.has(video?.codec_name ?? "") &&
  PLAYABLE_PIXEL_FORMATS.has(video?.pix_fmt ?? "");

/**
 * Whether the app can play a file as it is, from ffprobe's JSON. The preview copy is smaller and
 * worse than the original, so it is only for files that would not play at all.
 */
export function canPlayVideoAsIs(probeOutput: string): boolean {
  const streams = parseStreams(probeOutput);
  return (
    canPlayPicture(pictureOf(streams)) &&
    streams
      .filter((stream) => stream.codec_type === "audio")
      .every((stream) => PLAYABLE_AUDIO_CODECS.has(stream.codec_name ?? ""))
  );
}

export type VideoPreviewCommand = (
  command: string,
  args: string[],
  timeout: number,
) => Promise<string>;

const execFileAsync = promisify(execFile);

const runCommand: VideoPreviewCommand = async (command, args, timeout) => {
  // An app opened from the Finder does not get Homebrew's folders in its PATH.
  const extra = process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin"];
  const { stdout } = await execFileAsync(command, args, {
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    env: {
      ...process.env,
      ...(extra.length > 0
        ? { PATH: [process.env.PATH, ...extra].filter(Boolean).join(path.delimiter) }
        : {}),
    },
  });
  return String(stdout);
};

const conversions = new Map<string, Promise<string>>();

/**
 * Path of an MP4 copy to play in place of a video the app cannot decode, such as ProRes, or null
 * when the file should be played as it is. Copies are cached by the file's path, size and date.
 * Throws when a copy is needed and none could be made.
 */
export async function prepareVideoPreviewCopy(
  filePath: string,
  stats: { size: number; mtimeMs: number },
  {
    run = runCommand,
    platform = process.platform,
    cacheDir = VIDEO_PREVIEW_CACHE_DIR,
  }: { run?: VideoPreviewCommand; platform?: NodeJS.Platform; cacheDir?: string } = {},
): Promise<string | null> {
  const probe = await run("ffprobe", buildVideoPreviewProbeArgs(filePath), PROBE_TIMEOUT_MS).catch(
    () => null,
  );
  const picture = pictureOf(parseStreams(probe ?? ""));
  if (probe !== null && canPlayVideoAsIs(probe)) return null;
  // Without an answer from ffprobe, a MOV may well be ProRes, while an MP4 most likely plays.
  const isMov = path.extname(filePath).toLowerCase() === ".mov";
  const mayPlay = picture ? picture.codec_name === "hevc" : !isMov;
  if (mayPlay && stats.size > MAX_OPTIONAL_COPY_SIZE) return null;

  const key = createHash("sha256")
    .update(`${filePath}\0${stats.size}\0${Math.floor(stats.mtimeMs)}`)
    .digest("hex")
    .slice(0, 32);
  const copyPath = path.join(cacheDir, `${key}.mp4`);

  // Opening the same file again while it is being converted waits for the same copy.
  const running = conversions.get(copyPath);
  if (running) return running;

  const convert = async () => {
    try {
      await fs.access(copyPath);
      return copyPath;
    } catch {
      // Not made yet.
    }
    await fs.mkdir(cacheDir, { recursive: true });
    const partPath = path.join(cacheDir, `${key}.${process.pid}.part.mp4`);
    const attempts: Array<[string, string[]]> = [
      [
        "ffmpeg",
        buildVideoPreviewTranscodeArgs(filePath, partPath, {
          keepPicture: picture?.codec_name === "h264" && canPlayPicture(picture),
        }),
      ],
    ];
    if (platform === "darwin" && (picture || isMov)) {
      attempts.push(["/usr/bin/avconvert", buildMacVideoPreviewArgs(filePath, partPath)]);
    }
    let failure: unknown;
    try {
      for (const [command, args] of attempts) {
        try {
          await run(command, args, CONVERT_TIMEOUT_MS);
          await fs.rename(partPath, copyPath);
          return copyPath;
        } catch (error) {
          failure = error;
        }
      }
      throw failure;
    } finally {
      await fs.rm(partPath, { force: true });
    }
  };

  const conversion = convert().finally(() => conversions.delete(copyPath));
  conversions.set(copyPath, conversion);
  return conversion;
}
