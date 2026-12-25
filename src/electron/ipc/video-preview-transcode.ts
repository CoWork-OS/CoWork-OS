export function buildVideoPreviewTranscodeArgs(inputPath: string, outputPath: string): string[] {
  return [
    "-y",
    "-i",
    inputPath,
    "-map",
    "0:v:0",
    "-an",
    "-c:v",
    "libvpx",
    "-deadline",
    "realtime",
    "-cpu-used",
    "5",
    "-crf",
    "24",
    "-b:v",
    "1M",
    outputPath,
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

/**
 * Whether the app can play a file as it is, from ffprobe's JSON. The preview copy is small, silent
 * and visibly worse than the original, so it is only for files that would not play at all.
 */
export function canPlayVideoAsIs(probeOutput: string): boolean {
  let streams: Array<{ codec_type?: string; codec_name?: string; pix_fmt?: string }>;
  try {
    streams = JSON.parse(probeOutput)?.streams ?? [];
  } catch {
    return false;
  }
  if (!Array.isArray(streams)) return false;
  const video = streams.find((stream) => stream.codec_type === "video");
  const audio = streams.filter((stream) => stream.codec_type === "audio");
  return (
    PLAYABLE_VIDEO_CODECS.has(video?.codec_name ?? "") &&
    PLAYABLE_PIXEL_FORMATS.has(video?.pix_fmt ?? "") &&
    audio.every((stream) => PLAYABLE_AUDIO_CODECS.has(stream.codec_name ?? ""))
  );
}
