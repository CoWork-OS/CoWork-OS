/** One message of the simulator viewer: a letter for its kind, and its content. */
export interface ViewerMessage {
  kind: string;
  content: Buffer;
}

/** A full-size PNG of the largest iPad stays far below this. */
export const MAX_VIEWER_MESSAGE = 64 * 1024 * 1024;

/** Puts the viewer's messages together: four bytes of length, one letter, the content. */
export class ViewerMessages {
  private chunks: Buffer[] = [];
  private size = 0;

  /** Throws when the stream can't be the viewer's, after which nothing more can be read of it. */
  push(chunk: Buffer): ViewerMessage[] {
    this.chunks.push(chunk);
    this.size += chunk.length;
    const messages: ViewerMessage[] = [];
    while (this.size >= 4) {
      const length = this.head(4).readUInt32BE(0);
      if (length < 1 || length > MAX_VIEWER_MESSAGE)
        throw new Error("The simulator viewer sent something unreadable");
      if (this.size < 4 + length) break;
      const message = this.head(4 + length);
      messages.push({
        kind: String.fromCharCode(message[4]),
        content: message.subarray(5, 4 + length),
      });
      const rest = message.subarray(4 + length);
      this.chunks = [rest, ...this.chunks.slice(1)];
      this.size -= 4 + length;
    }
    return messages;
  }

  /** The first chunk, joined with as many of the next ones as it needs to hold `length` bytes. */
  private head(length: number): Buffer {
    if (this.chunks[0].length < length) {
      let size = 0;
      const count = this.chunks.findIndex((chunk) => (size += chunk.length) >= length) + 1;
      this.chunks = [Buffer.concat(this.chunks.slice(0, count)), ...this.chunks.slice(count)];
    }
    return this.chunks[0];
  }
}
