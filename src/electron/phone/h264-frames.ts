/** One picture of an H.264 stream, as the decoder takes it. */
export interface H264Frame {
  key: boolean;
  /** For example "avc1.42c02a". Set when the stream's settings come with this picture. */
  codec?: string;
  data: Buffer;
}

const SLICE = 1;
const KEY_SLICE = 5;
const SETTINGS = 7;
const START = Buffer.from([0, 0, 1]);

/**
 * Cuts an Annex B stream into pictures, wherever the chunks happen to end.
 *
 * A part of the stream ends where the next one starts, and a phone whose screen stands still sends
 * no next one: the last picture would wait. So the caller calls `flush` after a short silence. If
 * the rest of that picture then comes after all, `cut` turns true, and the stream has to be started
 * again, because the decoder got half a picture.
 */
export class H264Frames {
  cut = false;
  private bytes: Buffer = Buffer.alloc(0);
  /** Where in `bytes` no start of a part has been looked for yet. */
  private looked = 0;
  private flushed = false;
  private picture: Buffer[] = [];
  private hasSlice = false;
  private key = false;
  private codec: string | undefined;

  push(chunk: Buffer): H264Frame[] {
    this.bytes = this.bytes.length ? Buffer.concat([this.bytes, chunk]) : chunk;
    if (this.flushed) {
      // A new part starts with two or three zeros, and then a one.
      const [first = 0, second = 0, third = 0] = this.bytes;
      if (first !== 0 || second !== 0 || third > 1) {
        this.cut = true;
        return [];
      }
      if (this.bytes.length < 3) return [];
      this.flushed = false;
    }
    const frames: H264Frame[] = [];
    while (true) {
      const next = this.bytes.indexOf(START, Math.max(this.looked, 3));
      if (next < 0) {
        // The start of the next part may itself be split between two chunks.
        this.looked = Math.max(0, this.bytes.length - 2);
        return frames;
      }
      // A start can have a third zero in front, which belongs to it.
      const end = this.bytes[next - 1] === 0 ? next - 1 : next;
      if (end > 0) this.take(this.bytes.subarray(0, end), frames);
      this.bytes = this.bytes.subarray(end);
      this.looked = next - end + START.length;
    }
  }

  /** Whether a picture may be complete and only waits for the next one to begin. */
  get waiting(): boolean {
    return this.hasSlice || this.bytes.length > 4;
  }

  /** Takes what is there as complete. */
  flush(): H264Frame[] {
    const frames: H264Frame[] = [];
    if (this.bytes.length > 4) {
      this.take(this.bytes, frames);
      this.bytes = Buffer.alloc(0);
      this.looked = 0;
      this.flushed = true;
    }
    if (this.hasSlice) this.finish(frames);
    return frames;
  }

  private take(part: Buffer, frames: H264Frame[]): void {
    const start = part.indexOf(START);
    if (start < 0) return;
    const header = start + START.length;
    const type = part[header] & 31;
    const slice = type === SLICE || type === KEY_SLICE;
    // The first bit after the header is set on the first slice of a picture.
    if (this.hasSlice && (!slice || part[header + 1] & 0x80)) this.finish(frames);
    if (slice) this.hasSlice = true;
    if (type === KEY_SLICE) this.key = true;
    if (type === SETTINGS && part.length >= header + 4)
      this.codec = `avc1.${part.subarray(header + 1, header + 4).toString("hex")}`;
    this.picture.push(part);
  }

  private finish(frames: H264Frame[]): void {
    frames.push({
      key: this.key,
      ...(this.codec ? { codec: this.codec } : {}),
      data: Buffer.concat(this.picture),
    });
    this.picture = [];
    this.hasSlice = false;
    this.key = false;
    this.codec = undefined;
  }
}
