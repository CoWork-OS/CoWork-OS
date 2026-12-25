import { describe, expect, it } from "vitest";

import { buildVideoPreviewTranscodeArgs, canPlayVideoAsIs } from "../video-preview-transcode";

describe("buildVideoPreviewTranscodeArgs", () => {
  it("builds a video-only ffmpeg command so silent mp4 previews still transcode", () => {
    const args = buildVideoPreviewTranscodeArgs(
      "/workspace/artifacts/demo.mp4",
      "/tmp/demo-preview.webm",
    );

    expect(args).toEqual([
      "-y",
      "-i",
      "/workspace/artifacts/demo.mp4",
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
      "/tmp/demo-preview.webm",
    ]);
    expect(args).not.toContain("-c:a");
    expect(args).not.toContain("-b:a");
  });
});

describe("canPlayVideoAsIs", () => {
  const probe = (...streams: Array<Record<string, string>>) => JSON.stringify({ streams });
  const h264 = { codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" };

  it("plays an ordinary MP4 itself, so it keeps its quality and its sound", () => {
    expect(canPlayVideoAsIs(probe(h264))).toBe(true);
    expect(canPlayVideoAsIs(probe(h264, { codec_type: "audio", codec_name: "aac" }))).toBe(true);
  });

  it("asks for a copy when the picture or the sound would not play", () => {
    expect(canPlayVideoAsIs(probe({ ...h264, codec_name: "hevc" }))).toBe(false);
    expect(canPlayVideoAsIs(probe({ ...h264, pix_fmt: "yuv444p10le" }))).toBe(false);
    expect(canPlayVideoAsIs(probe(h264, { codec_type: "audio", codec_name: "ac3" }))).toBe(false);
  });

  it("asks for a copy when there is nothing to go by", () => {
    for (const output of ["", "not json", "{}", "null", '{"streams":{}}', probe()]) {
      expect(canPlayVideoAsIs(output)).toBe(false);
    }
  });
});
