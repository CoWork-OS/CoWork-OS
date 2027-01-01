import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreviewCommand } from "../../ipc/preview-command";
import {
  makeLibraryThumbnail,
  parseSoundLevels,
  soundLevelArgs,
  systemPictureUrl,
  textOfPage,
  videoFrameArgs,
} from "../library-thumbnail";

describe("small views of Library files", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-library-thumb-"));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  const write = async (name: string, contents: string | Buffer) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, contents);
    return file;
  };
  const noPicture = async () => null;
  const missing: PreviewCommand = async () => {
    throw new Error("spawn ffmpeg ENOENT");
  };
  const thumbnail = (file: string, run: PreviewCommand = missing, systemPicture = noPicture) =>
    makeLibraryThumbnail(file, { run, systemPicture, cacheDir: path.join(dir, "cache") });

  it("shows a frame from inside a video with its length, and makes it once", async () => {
    const file = await write("review.mp4", "video");
    const run = vi.fn<PreviewCommand>(async (command, args) => {
      if (command === "ffprobe") return "40.000000\n";
      await fs.writeFile(args.at(-1) ?? "", "frame");
      return "";
    });
    const shown = {
      type: "picture",
      dataUrl: `data:image/jpeg;base64,${Buffer.from("frame").toString("base64")}`,
      seconds: 40,
    };
    expect(await thumbnail(file, run)).toEqual(shown);
    expect(await thumbnail(file, run)).toEqual(shown);
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1][1].join(" ")).toContain("-ss 8.00");
    expect((await fs.readdir(path.join(dir, "cache"))).filter((name) => /part/.test(name))).toEqual(
      [],
    );
  });

  it("takes the first frame when there is none further in", async () => {
    const file = await write("still.mp4", "video");
    const run = vi.fn<PreviewCommand>(async (command, args) => {
      if (command === "ffprobe") return "0.1";
      if (args.includes("0.00")) await fs.writeFile(args.at(-1) ?? "", "first");
      return "";
    });
    expect(await thumbnail(file, run)).toMatchObject({ type: "picture" });
  });

  it("asks the system for a video without ffmpeg, and shows nothing when it has none either", async () => {
    const file = await write("clip.mov", "video");
    expect(await thumbnail(file)).toBeNull();
    const dataUrl = "data:image/jpeg;base64,AA==";
    expect(
      await makeLibraryThumbnail(file, {
        run: missing,
        systemPicture: async () => dataUrl,
        cacheDir: path.join(dir, "cache"),
      }),
    ).toEqual({ type: "picture", dataUrl });
  });

  it("keeps the true shape of the system's picture and leaves out the icon of an app", () => {
    const resize = vi.fn();
    const image = (width: number, height: number, corner: number) => ({
      isEmpty: () => false,
      getSize: () => ({ width, height }),
      toPNG: () => Buffer.from("png"),
      toJPEG: () => Buffer.from("jpg"),
      toBitmap: () => Buffer.from([255, 255, 255, corner]),
      resize,
    });
    resize.mockImplementation(({ width }) => image(width, 1, 255));
    const made = { isEmpty: () => false, toPNG: () => Buffer.from("made") };
    const jpeg = `data:image/jpeg;base64,${Buffer.from("jpg").toString("base64")}`;
    expect(systemPictureUrl(made, false, false, () => image(630, 1120, 255))).toBe(jpeg);
    expect(resize).toHaveBeenCalledWith({ width: 315, quality: "good" });
    const icon = () => image(512, 512, 0);
    expect(systemPictureUrl(made, false, false, icon)).toBeNull();
    expect(systemPictureUrl(made, true, true, icon)).toMatch(/^data:image\/png/);
  });

  it("never lets ffmpeg follow a file to the network", () => {
    for (const args of [videoFrameArgs("/a.mp4", 1, "/b.jpg"), soundLevelArgs("/a.wav", 1)]) {
      const input = args.indexOf("-i");
      expect(args.slice(input - 2, input)).toEqual(["-protocol_whitelist", "file"]);
    }
  });

  it("measures the shape of a sound against its loudest part", async () => {
    const line = (value: string) => `frame:0\nlavfi.astats.Overall.RMS_level=${value}\n`;
    expect(parseSoundLevels(["-20", "-26.0206", "-inf"].map(line).join(""))).toEqual([1, 0.5, 0]);
    expect(parseSoundLevels(line("-inf"))).toEqual([0]);
    const file = await write("music.wav", "sound");
    const run: PreviewCommand = async (command) => (command === "ffprobe" ? "42.5" : line("-9"));
    expect(await thumbnail(file, run)).toEqual({ type: "sound", levels: [1], seconds: 42.5 });
  });

  it("shows the opening lines of text without splitting a character", async () => {
    const note = await write("KAYNAK.md", "# Kaynak\n\nSesler ğüşiöç\n");
    expect(await thumbnail(note)).toEqual({ type: "text", text: "# Kaynak\n\nSesler ğüşiöç" });
    const oneLine = await write("long.txt", "x" + "ş".repeat(9_000));
    const long = await thumbnail(oneLine);
    expect(long?.type === "text" && long.text).toMatch(/^xş+$/);
    expect(await thumbnail(await write("data.bin2", Buffer.from([0, 1, 2, 0])))).toBeNull();
    expect(await thumbnail(await write("empty.md", ""))).toBeNull();
  });

  it("shows the first cells of a table", async () => {
    const file = await write("prices.csv", "Supplier,Price\nNorthwind,12\n");
    expect(await thumbnail(file)).toEqual({
      type: "table",
      rows: [
        ["Supplier", "Price"],
        ["Northwind", "12"],
      ],
    });
  });

  it("reads what a page says, not its code", () => {
    expect(
      textOfPage(
        "<html><head><title>Sale</title><style>p{}</style></head><body><h1 class='a'>Spring</h1><script>alert(1)</script><p>20% off &amp; more</p>",
      ),
    ).toBe("# Spring\n20% off & more");
    expect(textOfPage("<head><title>Only a title</title></head>")).toBe("Only a title");
  });

  it("has nothing for a file that is gone", async () => {
    expect(await thumbnail(path.join(dir, "gone.png"))).toBeNull();
  });
});
