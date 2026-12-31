import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildVideoPreviewTranscodeArgs,
  canPlayVideoAsIs,
  prepareVideoPreviewCopy,
} from "../video-preview-transcode";
import type { PreviewCommand } from "../preview-command";

const probe = (...streams: Array<Record<string, string>>) => JSON.stringify({ streams });
const h264 = { codec_type: "video", codec_name: "h264", pix_fmt: "yuv420p" };
const prores = { codec_type: "video", codec_name: "prores", pix_fmt: "yuv422p10le" };

describe("buildVideoPreviewTranscodeArgs", () => {
  it("keeps the sound but does not require any", () => {
    const args = buildVideoPreviewTranscodeArgs("/workspace/demo.mov", "/tmp/demo.mp4");
    expect(args).toContain("0:a:0?");
    expect(args).not.toContain("-an");
    expect(args.at(-1)).toBe("/tmp/demo.mp4");
  });

  it("leaves a playable picture alone when only the sound needs converting", () => {
    const args = buildVideoPreviewTranscodeArgs("/a.mov", "/b.mp4", { keepPicture: true });
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
    expect(args).not.toContain("-vf");
  });
});

describe("canPlayVideoAsIs", () => {
  it("plays an ordinary MP4 itself, so it keeps its quality and its sound", () => {
    expect(canPlayVideoAsIs(probe(h264))).toBe(true);
    expect(canPlayVideoAsIs(probe(h264, { codec_type: "audio", codec_name: "aac" }))).toBe(true);
  });

  it("asks for a copy when the picture or the sound would not play", () => {
    expect(canPlayVideoAsIs(probe(prores))).toBe(false);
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

describe("prepareVideoPreviewCopy", () => {
  const GB = 1024 * 1024 * 1024;
  let cacheDir: string;
  let commands: string[];

  beforeEach(async () => {
    cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), "video-preview-test-"));
    commands = [];
  });
  afterEach(() => fs.rm(cacheDir, { recursive: true, force: true }));

  /** Stands in for the programs: `probed` is ffprobe's answer, null when it isn't installed. */
  const programs =
    (probed: string | null, { ffmpeg = true } = {}): PreviewCommand =>
    async (command, args) => {
      commands.push(path.basename(command));
      if (command === "ffprobe") {
        if (probed === null) throw new Error("ENOENT");
        return probed;
      }
      if (command === "ffmpeg" && !ffmpeg) throw new Error("ENOENT");
      await fs.writeFile(
        args.find((arg) => arg.startsWith(cacheDir))!,
        "copy",
      );
      return "";
    };
  const prepare = (
    file: string,
    size: number,
    run: PreviewCommand,
    platform: NodeJS.Platform = "darwin",
  ) =>
    prepareVideoPreviewCopy(
      file,
      { size, mtimeMs: 1, ino: 1, ctimeMs: 1, blocks: 0, dev: 1 },
      { run, platform, cacheDir },
    );

  it("converts a ProRes file of any size, once", async () => {
    const run = programs(probe(prores));
    const [first, second] = await Promise.all([
      prepare("/w/clip.mov", 4 * GB, run),
      prepare("/w/clip.mov", 4 * GB, run),
    ]);
    expect(await fs.readFile(first!, "utf8")).toBe("copy");
    expect(second).toBe(first);
    expect(await prepare("/w/clip.mov", 4 * GB, run)).toBe(first);
    expect(commands.filter((command) => command === "ffmpeg")).toHaveLength(1);
    expect(await fs.readdir(cacheDir)).toHaveLength(1);
  });

  it("gives files with the same name in different folders their own copies", async () => {
    const run = programs(probe(prores));
    expect(await prepare("/a/clip.mov", 1, run)).not.toBe(await prepare("/b/clip.mov", 1, run));
  });

  it("makes a new copy when another file with the same size and date took the place", async () => {
    const run = programs(probe(prores));
    // Not below the cache: the programs above take the first path in there for the copy.
    const file = path.join(path.dirname(cacheDir), `clip-${path.basename(cacheDir)}.mov`);
    const saved = new Date("2026-01-03T08:30:00Z");
    const open = async () =>
      prepareVideoPreviewCopy(file, await fs.stat(file), { run, platform: "darwin", cacheDir });
    try {
      await fs.writeFile(file, "content-A");
      await fs.utimes(file, saved, saved);
      const first = await open();
      await fs.chmod(file, 0o600);
      expect(await open()).toBe(first);
      await fs.writeFile(`${file}.new`, "content-B");
      await fs.utimes(`${file}.new`, saved, saved);
      await fs.rename(`${file}.new`, file);
      expect(await open()).not.toBe(first);
    } finally {
      await fs.rm(file, { force: true });
    }
  });

  it("plays a MOV that needs no copy, and a large H.265 one, as they are", async () => {
    expect(await prepare("/w/a.mov", GB, programs(probe(h264)))).toBeNull();
    const hevc = probe({ ...h264, codec_name: "hevc" });
    expect(await prepare("/w/b.mov", GB, programs(hevc))).toBeNull();
    expect(commands).toEqual(["ffprobe", "ffprobe"]);
  });

  it("always copies a container the player cannot open, keeping a picture it can show", async () => {
    let args: string[] = [];
    const base = programs(probe(h264));
    const run: PreviewCommand = (command, given, timeout) => {
      args = given;
      return base(command, given, timeout);
    };
    expect(await prepare("/w/clip.mkv", GB, run)).not.toBeNull();
    expect(args[args.indexOf("-c:v") + 1]).toBe("copy");
    expect(await prepare("/w/clip.m4v", GB, programs(probe(h264)))).toBeNull();
  });

  it("uses the converter of macOS for a MOV when ffmpeg is not installed", async () => {
    const run = programs(null, { ffmpeg: false });
    expect(await prepare("/w/clip.mov", GB, run)).not.toBeNull();
    expect(commands).toEqual(["ffprobe", "ffmpeg", "avconvert"]);
  });

  it("fails without leaving a partial copy when nothing can convert the file", async () => {
    const run = programs(probe(prores), { ffmpeg: false });
    await expect(prepare("/w/clip.mov", GB, run, "linux")).rejects.toThrow("ENOENT");
    expect(await fs.readdir(cacheDir)).toEqual([]);
  });
});
