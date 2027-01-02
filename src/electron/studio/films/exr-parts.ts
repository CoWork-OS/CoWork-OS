/**
 * The layers of an OpenEXR file. Blender can write each layer as a part of its own, and ffmpeg
 * can't decode such a file. It can decode a file with one part, so the part to show is copied into
 * one, as it is: nothing is unpacked here, and every compression ffmpeg knows works.
 *
 * Frames come from rented machines and programs, so every size in them is checked before use.
 */
import * as fs from "node:fs/promises";

const MAGIC = 20000630;
const MULTIPART = 0x1000;
/** Deep data has no plain picture. */
const DEEP = 0x800;
const MAX_HEADER_BYTES = 1024 * 1024;
const MAX_PARTS = 64;
const MAX_CHUNKS = 100_000;
const MAX_PART_BYTES = 512 * 1024 * 1024;
/** They tell the parts of a file apart; a file with one part has none of them. */
const PART_ATTRIBUTES = new Set(["name", "type", "chunkCount", "version"]);

export interface ExrPart {
  /** Names of its layers with colour; "" for a picture without the name of a layer. */
  layers: string[];
  type: string;
  attributes: Buffer[];
  chunks: number;
  /** Where the table of its chunks starts. */
  table: number;
}

export interface ExrFile {
  version: number;
  multipart: boolean;
  parts: ExrPart[];
}

/** A kind of file that nothing here can show, damaged or not. The message names the kind. */
export class UnsupportedPictureError extends Error {}

/** Null when this is no whole header. Throws `UnsupportedPictureError` for deep data. */
export async function readExr(file: string): Promise<ExrFile | null> {
  const handle = await fs.open(file, "r");
  try {
    const buffer = Buffer.alloc(MAX_HEADER_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return parseHeaders(buffer.subarray(0, bytesRead));
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  } finally {
    await handle.close();
  }
}

function parseHeaders(data: Buffer): ExrFile | null {
  if (data.readInt32LE(0) !== MAGIC) return null;
  const version = data.readInt32LE(4);
  if (version & DEEP) throw new UnsupportedPictureError("OpenEXR with deep data");
  const multipart = (version & MULTIPART) !== 0;
  let at = 8;
  const text = () => {
    const end = data.indexOf(0, at);
    if (end < 0) throw new RangeError("The header does not end.");
    const found = data.toString("latin1", at, end);
    at = end + 1;
    return found;
  };
  const parts: ExrPart[] = [];
  do {
    const part: ExrPart = {
      layers: [],
      type: "scanlineimage",
      attributes: [],
      chunks: 0,
      table: 0,
    };
    while (data.readUInt8(at) !== 0) {
      const start = at;
      const name = text();
      text();
      const size = data.readUInt32LE(at);
      const from = at + 4;
      at = from + size;
      if (at > data.length) throw new RangeError("The header does not end.");
      const value = data.subarray(from, at);
      if (name === "channels") part.layers = layersOf(value);
      if (name === "type") part.type = value.toString("latin1");
      if (name === "chunkCount") part.chunks = value.readInt32LE(0);
      if (!PART_ATTRIBUTES.has(name)) part.attributes.push(Buffer.from(data.subarray(start, at)));
    }
    at += 1;
    parts.push(part);
    if (parts.length > MAX_PARTS) return null;
  } while (multipart && data.readUInt8(at) !== 0);
  let table = at + 1;
  for (const part of parts) {
    if (multipart && (part.chunks <= 0 || part.chunks > MAX_CHUNKS)) return null;
    part.table = table;
    table += part.chunks * 8;
  }
  return { version, multipart, parts };
}

function layersOf(channels: Buffer): string[] {
  const names = new Set<string>();
  // A name, its end, and 16 bytes about the channel.
  for (let at = 0; at < channels.length && channels[at] !== 0;) {
    const end = channels.indexOf(0, at);
    if (end < 0) break;
    names.add(channels.toString("latin1", at, end));
    at = end + 17;
  }
  return [...names].flatMap((name) => {
    const layer = /^(.*\.)?R$/.exec(name);
    if (!layer) return [];
    const prefix = layer[1] ?? "";
    return names.has(`${prefix}G`) && names.has(`${prefix}B`) ? [prefix.slice(0, -1)] : [];
  });
}

/** Writes one part of a file with several as a file of its own. Throws when it is damaged. */
export async function copyExrPart(
  file: string,
  exr: ExrFile,
  index: number,
  target: string,
  signal: AbortSignal,
): Promise<void> {
  const part = exr.parts[index];
  if (part.type !== "scanlineimage") {
    throw new UnsupportedPictureError("OpenEXR with tiles in several parts");
  }
  const source = await fs.open(file, "r");
  try {
    const read = async (bytes: number, from: number) => {
      const buffer = Buffer.alloc(bytes);
      const { bytesRead } = await source.read(buffer, 0, bytes, from);
      if (bytesRead !== bytes) throw new RangeError("The file is cut off.");
      return buffer;
    };
    const offsets = await read(part.chunks * 8, part.table);
    const start = Buffer.alloc(8);
    start.writeInt32LE(MAGIC, 0);
    start.writeInt32LE(exr.version & ~MULTIPART, 4);
    const header = Buffer.concat([start, ...part.attributes, Buffer.from([0])]);
    const table = Buffer.alloc(part.chunks * 8);
    const copy = await fs.open(target, "w");
    try {
      let to = header.length + table.length;
      for (let chunk = 0; chunk < part.chunks; chunk += 1) {
        signal.throwIfAborted();
        const from = Number(offsets.readBigUInt64LE(chunk * 8));
        if (!Number.isSafeInteger(from)) throw new RangeError("The file is damaged.");
        // The number of the part, the first line and the size. A file with one part has no number.
        const head = await read(12, from);
        const size = head.readUInt32LE(8);
        if (head.readInt32LE(0) !== index || to + size > MAX_PART_BYTES) {
          throw new RangeError("The file is damaged or too large.");
        }
        table.writeBigUInt64LE(BigInt(to), chunk * 8);
        await copy.write(await read(size + 8, from + 4), 0, size + 8, to);
        to += size + 8;
      }
      await copy.write(Buffer.concat([header, table]), 0, header.length + table.length, 0);
    } finally {
      await copy.close();
    }
  } finally {
    await source.close();
  }
}
