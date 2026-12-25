/**
 * The small part of the tar format file transfers need: regular files and their paths. Writing
 * and reading it here, rather than with the computer's own tar, means the files sent are exactly
 * the ones that were checked, and an archive from a remote machine can only ever produce plain
 * files (no links, devices, owners or absolute paths).
 */
import { Readable } from "stream";

const BLOCK = 512;
/** Extended headers hold a path and little else. */
const MAX_EXTENDED_HEADER = 64 * 1024;

export interface TarSource {
  /** Relative path with forward slashes. */
  path: string;
  size: number;
  executable: boolean;
  /** Yields exactly `size` bytes. */
  read: () => AsyncIterable<Buffer>;
}

export interface TarEntry {
  path: string;
  size: number;
  executable: boolean;
  /** The entry's bytes. Whatever is not read is skipped. */
  content: AsyncIterable<Buffer>;
}

function header(name: string, size: number, mode: number, type: "0" | "x"): Buffer {
  const block = Buffer.alloc(BLOCK);
  const octal = (value: number, offset: number, length: number) =>
    block.write(`${value.toString(8).padStart(length - 1, "0")}\0`, offset, "ascii");
  block.write(name, 0, 100, "utf8");
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(Math.floor(Date.now() / 1000), 136, 12);
  block.write("        ", 148, "ascii");
  block.write(type, 156, "ascii");
  block.write("ustar\x0000", 257, "ascii");
  const sum = block.reduce((total, byte) => total + byte, 0);
  block.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
  return block;
}

const padding = (size: number) => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);

/** One `<length> path=<value>\n` record; the length counts its own digits. */
function pathRecord(value: string): Buffer {
  const body = Buffer.byteLength(` path=${value}\n`);
  let length = body + String(body).length;
  if (body + String(length).length !== length) length = body + String(length).length;
  return Buffer.from(`${length} path=${value}\n`);
}

async function* archive(sources: AsyncIterable<TarSource> | Iterable<TarSource>) {
  for await (const source of sources) {
    if (Buffer.byteLength(source.path) > 100) {
      const record = pathRecord(source.path);
      yield header("path", record.length, 0o644, "x");
      yield Buffer.concat([record, padding(record.length)]);
    }
    const shortName = Buffer.from(source.path).subarray(0, 100).toString("latin1");
    const name =
      Buffer.byteLength(source.path) > 100 ? shortName.replace(/[^ -~]/g, "_") : source.path;
    yield header(name, source.size, source.executable ? 0o755 : 0o644, "0");
    let sent = 0;
    for await (const chunk of source.read()) {
      sent += chunk.length;
      yield chunk;
    }
    if (sent !== source.size) throw new Error(`${source.path} changed while it was being sent.`);
    yield padding(source.size);
  }
  yield Buffer.alloc(BLOCK * 2);
}

export function createTarStream(sources: AsyncIterable<TarSource> | Iterable<TarSource>): Readable {
  return Readable.from(archive(sources), { objectMode: false });
}

class ByteReader {
  private readonly iterator: AsyncIterator<Buffer>;
  private rest: Buffer = Buffer.alloc(0);

  constructor(source: AsyncIterable<Buffer>) {
    this.iterator = source[Symbol.asyncIterator]();
  }

  /** Up to `limit` bytes, or null at the end. */
  async some(limit: number): Promise<Buffer | null> {
    while (this.rest.length === 0) {
      const next = await this.iterator.next();
      if (next.done) return null;
      this.rest = next.value;
    }
    const chunk = this.rest.subarray(0, limit);
    this.rest = this.rest.subarray(chunk.length);
    return chunk;
  }

  async exactly(length: number): Promise<Buffer | null> {
    const chunks: Buffer[] = [];
    let missing = length;
    while (missing > 0) {
      const chunk = await this.some(missing);
      if (!chunk) {
        if (missing === length) return null;
        throw new Error("The transfer ended early.");
      }
      chunks.push(chunk);
      missing -= chunk.length;
    }
    return Buffer.concat(chunks);
  }
}

function readSize(block: Buffer): number {
  if (block[124] & 0x80) {
    // Sizes from 8 GiB up are stored as a binary number.
    let size = block[124] & 0x7f;
    for (let i = 125; i < 136; i++) size = size * 256 + block[i];
    if (!Number.isSafeInteger(size)) throw new Error("The transfer holds an invalid file size.");
    return size;
  }
  const text = block.toString("ascii", 124, 136).replace(/[\0 ]+/g, "");
  if (!/^[0-7]*$/.test(text)) throw new Error("The transfer holds an invalid file size.");
  return text ? Number.parseInt(text, 8) : 0;
}

const readText = (block: Buffer, start: number, end: number) => {
  const field = block.subarray(start, end);
  const zero = field.indexOf(0);
  return field.toString("utf8", 0, zero < 0 ? field.length : zero);
};

function parseExtendedHeader(data: Buffer): { path?: string; size?: number } {
  const result: { path?: string; size?: number } = {};
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    const length = Number(data.toString("ascii", offset, space));
    if (space < 0 || !Number.isInteger(length) || length <= 0 || offset + length > data.length)
      break;
    const record = data.toString("utf8", space + 1, offset + length - 1);
    const equals = record.indexOf("=");
    const key = record.slice(0, equals);
    const value = record.slice(equals + 1);
    if (key === "path") result.path = value;
    if (key === "size" && /^\d{1,15}$/.test(value)) result.size = Number(value);
    offset += length;
  }
  return result;
}

/**
 * The regular files of an archive, in order. Folders, links and devices are left out; `onLink`
 * hears of each link, since the person may count on the file it stands for.
 */
export async function* readTar(
  source: AsyncIterable<Buffer>,
  onLink?: (path: string) => void,
): AsyncGenerator<TarEntry> {
  const reader = new ByteReader(source);
  let extended: { path?: string; size?: number } = {};
  for (;;) {
    const block = await reader.exactly(BLOCK);
    if (!block) return;
    if (block.every((byte) => byte === 0)) continue;
    const stored = Number.parseInt(readText(block, 148, 156).trim(), 8);
    const sum = block.reduce(
      (total, byte, index) => total + (index >= 148 && index < 156 ? 0x20 : byte),
      0,
    );
    if (stored !== sum) throw new Error("The transfer is damaged.");
    const type = String.fromCharCode(block[156]);
    const headerSize = readSize(block);
    if (type === "x" || type === "g") {
      if (headerSize > MAX_EXTENDED_HEADER) throw new Error("The transfer is damaged.");
      const data = await reader.exactly(headerSize);
      await reader.exactly(padding(headerSize).length);
      if (type === "x" && data) extended = parseExtendedHeader(data);
      continue;
    }
    const prefix = readText(block, 345, 500);
    const name = readText(block, 0, 100);
    const entryPath = extended.path ?? (prefix ? `${prefix}/${name}` : name);
    const size = extended.size ?? headerSize;
    extended = {};
    let remaining = size;
    const content = (async function* () {
      while (remaining > 0) {
        const chunk = await reader.some(remaining);
        if (!chunk) throw new Error("The transfer ended early.");
        remaining -= chunk.length;
        yield chunk;
      }
    })();
    if (type === "0" || type === "\0") {
      const executable = (Number.parseInt(readText(block, 100, 108).trim(), 8) & 0o100) !== 0;
      yield { path: entryPath, size, executable, content };
    } else if (type === "1" || type === "2") onLink?.(entryPath);
    // Skip what the caller did not read, and the data of entries that are left out.
    while (remaining > 0) {
      const chunk = await reader.some(remaining);
      if (!chunk) throw new Error("The transfer ended early.");
      remaining -= chunk.length;
    }
    await reader.exactly(padding(size).length);
  }
}
