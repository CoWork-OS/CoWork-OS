import { describe, expect, it } from "vitest";
import { H264Frames, type H264Frame } from "../h264-frames";

const part = (header: number, ...rest: number[]) => Buffer.from([0, 0, 0, 1, header, ...rest]);
const SETTINGS = part(0x67, 0x42, 0xc0, 0x2a, 9, 9);
const MORE_SETTINGS = part(0x68, 5, 5);
// The first bit after the header says that a new picture begins.
const KEY = part(0x65, 0x88, 1, 2, 3);
const KEY_REST = part(0x65, 0x11, 4, 5, 6);
const NEXT = part(0x41, 0x9a, 7, 7);
const LAST = part(0x41, 0x9b, 8, 8);
const STREAM = Buffer.concat([SETTINGS, MORE_SETTINGS, KEY, KEY_REST, NEXT, LAST]);
const EXPECTED: H264Frame[] = [
  {
    key: true,
    codec: "avc1.42c02a",
    data: Buffer.concat([SETTINGS, MORE_SETTINGS, KEY, KEY_REST]),
  },
  { key: false, data: NEXT },
  { key: false, data: LAST },
];

function read(stream: Buffer, size: number) {
  const frames = new H264Frames();
  const found: H264Frame[] = [];
  for (let at = 0; at < stream.length; at += size)
    found.push(...frames.push(stream.subarray(at, at + size)));
  found.push(...frames.flush());
  return { frames, found };
}

describe("H.264 pictures", () => {
  it("finds the same pictures wherever the chunks are cut", () => {
    for (let size = 1; size <= STREAM.length; size += 1) {
      const { found, frames } = read(STREAM, size);
      expect(found, `chunks of ${size}`).toEqual(EXPECTED);
      expect(frames.cut).toBe(false);
    }
  });

  it("takes start codes of three bytes too", () => {
    const short = Buffer.concat([SETTINGS, KEY, NEXT.subarray(1), LAST.subarray(1)]);
    const { found } = read(short, 7);
    expect(found.map(({ data }) => data.length)).toEqual([
      SETTINGS.length + KEY.length,
      NEXT.length - 1,
      LAST.length - 1,
    ]);
  });

  it("gives the last picture out when the phone goes quiet", () => {
    const frames = new H264Frames();
    expect(frames.push(Buffer.concat([SETTINGS, KEY]))).toEqual([]);
    expect(frames.waiting).toBe(true);
    expect(frames.flush()).toHaveLength(1);
    expect(frames.waiting).toBe(false);
    expect(frames.flush()).toEqual([]);
    // What comes later begins a new picture, also when it comes byte by byte.
    const later = [...NEXT].flatMap((byte) => frames.push(Buffer.from([byte])));
    expect([...later, ...frames.flush()]).toEqual([{ key: false, data: NEXT }]);
    expect(frames.cut).toBe(false);
  });

  it("notices when a picture was given out too early", () => {
    const frames = new H264Frames();
    frames.push(Buffer.concat([SETTINGS, KEY.subarray(0, 7)]));
    expect(frames.flush()).toHaveLength(1);
    expect(frames.push(KEY.subarray(7))).toEqual([]);
    expect(frames.cut).toBe(true);
  });
});
