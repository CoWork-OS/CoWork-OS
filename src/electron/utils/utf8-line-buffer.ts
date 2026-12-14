/** Incrementally decode LF/CRLF streams without rescanning an unfinished line. */
export class Utf8LineBuffer {
  private readonly decoder = new TextDecoder();
  private partial = "";

  /** Return false when the consumer has finished, even mid-chunk. */
  push(
    bytes: Uint8Array | undefined,
    consume: (line: string) => boolean | void,
    done = false,
  ): boolean {
    const chunk = this.decoder.decode(bytes, { stream: !done });
    let start = 0;
    let newline: number;
    while ((newline = chunk.indexOf("\n", start)) !== -1) {
      const line = this.partial + chunk.slice(start, newline);
      this.partial = "";
      if (consume(line.endsWith("\r") ? line.slice(0, -1) : line) === false) return false;
      start = newline + 1;
    }
    this.partial += chunk.slice(start);
    if (!done || !this.partial) return true;
    const last = this.partial;
    this.partial = "";
    return consume(last.endsWith("\r") ? last.slice(0, -1) : last) !== false;
  }
}
