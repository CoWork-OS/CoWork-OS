import * as path from "path";
import type { VersionFacts } from "../utils/file-version";
import { runPreviewCommand, type PreviewCommand } from "./preview-command";
import { cachedPreviewCopy } from "./preview-copy";

const PROBE_TIMEOUT_MS = 60_000;
// ProRes and other editing formats run to gigabytes for a short clip.
const CONVERT_TIMEOUT_MS = 10 * 60_000;
// The player opens these containers itself, given a codec it knows. Others always need a copy.
const PLAYABLE_CONTAINERS = new Set([".mp4", ".m4v", ".mov"]);
// Pictures that can move into an MP4 unchanged.
const MP4_PICTURE_CODECS = new Set(["h264", "vp9", "av1"]);
// A larger H.265 file is played as it is: most Macs can, and a copy would take long.
const MAX_OPTIONAL_COPY_SIZE = 64 * 1024 * 1024;

/** An MP4 copy with sound, at most 1920 wide. `keepPicture` copies the picture unchanged. */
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

/**
 * Path of an MP4 copy to play in place of a video the app cannot decode, such as ProRes, or null
 * when the file should be played as it is. Throws when a copy is needed and none could be made.
 */
export async function prepareVideoPreviewCopy(
  filePath: string,
  stats: VersionFacts,
  {
    run = runPreviewCommand,
    platform = process.platform,
    cacheDir,
  }: { run?: PreviewCommand; platform?: NodeJS.Platform; cacheDir?: string } = {},
): Promise<string | null> {
  const probe = await run("ffprobe", buildVideoPreviewProbeArgs(filePath), PROBE_TIMEOUT_MS).catch(
    () => null,
  );
  const picture = pictureOf(parseStreams(probe ?? ""));
  const extension = path.extname(filePath).toLowerCase();
  const playableContainer = PLAYABLE_CONTAINERS.has(extension);
  if (playableContainer) {
    if (probe !== null && canPlayVideoAsIs(probe)) return null;
    // Without an answer from ffprobe, a MOV may well be ProRes, while an MP4 most likely plays.
    const mayPlay = picture ? picture.codec_name === "hevc" : extension !== ".mov";
    if (mayPlay && stats.size > MAX_OPTIONAL_COPY_SIZE) return null;
  }

  const keepPicture = canPlayPicture(picture) && MP4_PICTURE_CODECS.has(picture?.codec_name ?? "");
  const attempts = [
    (output: string) =>
      run(
        "ffmpeg",
        buildVideoPreviewTranscodeArgs(filePath, output, { keepPicture }),
        CONVERT_TIMEOUT_MS,
      ),
  ];
  if (platform === "darwin" && (picture || extension === ".mov")) {
    attempts.push((output) =>
      run("/usr/bin/avconvert", buildMacVideoPreviewArgs(filePath, output), CONVERT_TIMEOUT_MS),
    );
  }
  return cachedPreviewCopy({ filePath, stats, extension: ".mp4", attempts, cacheDir });
}
