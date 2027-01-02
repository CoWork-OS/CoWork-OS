import * as fs from "node:fs/promises";
import * as path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyExrPart, readExr } from "../exr-parts";
import { FramePictures, type PictureProcess } from "../frame-picture";
import { tempFolder } from "./helpers";

let root: string;
beforeEach(async () => {
  root = await tempFolder();
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

const int = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32LE(value);
  return bytes;
};
const long = (value: number) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(value));
  return bytes;
};
const attribute = (name: string, type: string, value: Buffer) =>
  Buffer.concat([Buffer.from(`${name}\0${type}\0`), int(value.length), value]);
const channels = (names: string[]) =>
  attribute(
    "channels",
    "chlist",
    Buffer.concat([
      ...names.flatMap((name) => [Buffer.from(`${name}\0`), Buffer.alloc(16)]),
      Buffer.from([0]),
    ]),
  );
const rgba = (layer: string) => ["A", "B", "G", "R"].map((name) => `${layer}.${name}`);
const start = (version: number) => Buffer.concat([int(20000630), int(version)]);
const end = Buffer.from([0]);

/** A file as Blender writes it: a part for each layer, each with two chunks. */
function severalParts(layers: string[]): Buffer {
  const headers = layers.map((layer) =>
    Buffer.concat([
      channels(layer === "depth" ? ["depth.V"] : rgba(layer)),
      attribute("chunkCount", "int", int(2)),
      attribute("name", "string", Buffer.from(layer)),
      attribute("type", "string", Buffer.from("scanlineimage")),
      end,
    ]),
  );
  const head = Buffer.concat([start(0x1002), ...headers, end]);
  const chunks = layers.flatMap((layer, part) =>
    [0, 16].map((line) => {
      const data = Buffer.from(`${layer} ${line}`);
      return Buffer.concat([int(part), int(line), int(data.length), data]);
    }),
  );
  let at = head.length + chunks.length * 8;
  const offsets = chunks.map((chunk) => {
    at += chunk.length;
    return long(at - chunk.length);
  });
  return Buffer.concat([head, ...offsets, ...chunks]);
}
const write = async (name: string, data: Buffer) => {
  const file = path.join(root, name);
  await fs.writeFile(file, data);
  return file;
};

/** Stands in for ffmpeg: a layer is as bright as `light` says. */
function setup(light: (layer: string) => number) {
  const runs: Array<{ layer: string; grey: boolean; input: Buffer }> = [];
  const pictures = new FramePictures({
    dir: path.join(root, "pictures"),
    now: Date.now,
    imageThumbnail: async () => null,
    findProgram: async () => "ffmpeg",
    spawn: (_command, args) => {
      const layer = args[args.indexOf("-layer") + 1];
      const grey = args.includes("rawvideo");
      const stdout = new PassThrough();
      const child: PictureProcess = {
        stdout,
        stderr: new PassThrough(),
        kill: () => true,
        on: (event, listener) => {
          if (event !== "close") return;
          void fs.readFile(args[args.indexOf("-i") + 1]).then((input) => {
            runs.push({ layer, grey, input });
            stdout.write(grey ? Buffer.alloc(16, light(layer)) : Buffer.from(layer));
            setImmediate(() => (listener as (code: number) => void)(0));
          });
        },
      };
      return child;
    },
  });
  return { pictures, runs };
}
const shown = (answer: object) =>
  "dataUrl" in answer ? Buffer.from(String(answer.dataUrl).split(",")[1], "base64").toString() : "";

describe("an OpenEXR file with several parts", () => {
  it("is read by its layers with colour, and one part becomes a file of its own", async () => {
    const file = await write("1.exr", severalParts(["sky", "flame", "depth"]));
    const exr = (await readExr(file))!;
    expect(exr.parts.map(({ layers }) => layers)).toEqual([["sky"], ["flame"], []]);
    const copy = path.join(root, "copy");
    await copyExrPart(file, exr, 1, copy, new AbortController().signal);
    const header = Buffer.concat([start(2), channels(rgba("flame")), end]);
    const data = [0, 16].map((line) => {
      const text = Buffer.from(`flame ${line}`);
      return Buffer.concat([int(line), int(text.length), text]);
    });
    const first = header.length + 16;
    expect(await fs.readFile(copy)).toEqual(
      Buffer.concat([header, long(first), long(first + data[0].length), ...data]),
    );
  });

  it("shows the brightest layer, which holds all the light, and asks that once a folder", async () => {
    const layers = ["sky", "flame", "noisy", "depth"];
    const first = await write("1.exr", severalParts(layers));
    const second = await write("2.exr", severalParts(layers));
    const { pictures, runs } = setup((layer) => ({ sky: 90, flame: 10, noisy: 100 })[layer] ?? 0);
    expect(shown(await pictures.get(first, 200))).toBe("noisy");
    expect(runs.map(({ layer }) => layer)).toEqual(["sky", "flame", "noisy", "noisy"]);
    expect(runs.every(({ input }) => input.readInt32LE(4) === 2)).toBe(true);
    runs.length = 0;
    expect(shown(await pictures.get(second, 200))).toBe("noisy");
    expect(runs).toHaveLength(1);
    const left = await fs.readdir(path.join(root, "pictures"));
    expect(left.filter((name) => !name.endsWith(".jpg"))).toEqual([]);
  });

  it("does not hold a tie against the next frame, and takes Blender's combined layer at once", async () => {
    const tie = await write("1.exr", severalParts(["sky", "noisy"]));
    const other = await write("2.exr", severalParts(["sky", "noisy"]));
    let noisy = 90;
    const { pictures, runs } = setup((layer) => (layer === "sky" ? 90 : noisy));
    await pictures.get(tie, 200);
    noisy = 120;
    expect(shown(await pictures.get(other, 200))).toBe("noisy");
    runs.length = 0;
    const combined = await write(
      "3.exr",
      severalParts(["ViewLayer.Diffuse", "ViewLayer.Combined"]),
    );
    expect(shown(await pictures.get(combined, 200))).toBe("ViewLayer.Combined");
    expect(runs).toHaveLength(1);
  });

  it("names the kind of a file that can't be shown, and does not call it damaged", async () => {
    const { pictures, runs } = setup(() => 50);
    const tiled = Buffer.from(
      severalParts(["sky"]).toString("latin1").replace("scanlineimage", "tiledimage\0\0\0"),
      "latin1",
    );
    tiled.writeInt32LE(10, tiled.indexOf("tiledimage") - 4);
    const files = {
      "deep data": Buffer.concat([start(0x802), end]),
      "without a layer in colour": severalParts(["depth"]),
      "tiles in several parts": Buffer.concat([
        tiled.subarray(0, tiled.indexOf("tiledimage") + 10),
        tiled.subarray(tiled.indexOf("tiledimage") + 13),
      ]),
    };
    for (const [kind, data] of Object.entries(files)) {
      const answer = await pictures.get(await write(`${kind}.exr`, data), 200);
      expect(answer).toEqual({ problem: expect.stringContaining(kind) });
      expect(JSON.stringify(answer)).not.toContain("damaged");
    }
    expect(runs).toEqual([]);
  });

  it("says that a damaged one can't be read", async () => {
    const whole = severalParts(["sky"]);
    const { pictures } = setup(() => 50);
    const problem = { problem: expect.stringContaining("could not be read") };
    const cut = await write("1.exr", whole.subarray(0, whole.length - 3));
    expect(await pictures.get(cut, 200)).toEqual(problem);
    const wild = Buffer.from(whole);
    wild.writeBigUInt64LE(2n ** 62n, whole.length - 2 * 12 - "sky 0sky 16".length - 16);
    expect(await pictures.get(await write("2.exr", wild), 200)).toEqual(problem);
  });
});
