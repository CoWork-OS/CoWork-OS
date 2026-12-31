import { describe, expect, it } from "vitest";
import { MAX_VIEWER_MESSAGE, ViewerMessages, type ViewerMessage } from "../viewer-messages";

function message(kind: string, content: Buffer | string): Buffer {
  const body = Buffer.concat([Buffer.from(kind), Buffer.from(content)]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([length, body]);
}
const picture = Buffer.from(Array.from({ length: 300 }, (_, index) => index % 256));
const stream = Buffer.concat([
  message("e", '{"event":"ready"}'),
  message("f", picture),
  message("p", ""),
]);
const readable = (messages: ViewerMessage[]) =>
  messages.map(({ kind, content }) => [kind, Buffer.from(content).toString("hex")]);

describe("messages of the simulator viewer", () => {
  it("come out whole wherever the chunks are cut", () => {
    const whole = readable(new ViewerMessages().push(stream));
    expect(whole.map(([kind]) => kind)).toEqual(["e", "f", "p"]);
    expect(whole[1][1]).toBe(picture.toString("hex"));
    for (const size of [1, 2, 3, 5, 64, 300]) {
      const messages = new ViewerMessages();
      const found: ViewerMessage[] = [];
      for (let at = 0; at < stream.length; at += size)
        found.push(...messages.push(stream.subarray(at, at + size)));
      expect(readable(found), `chunks of ${size}`).toEqual(whole);
    }
  });

  it.each([0, MAX_VIEWER_MESSAGE + 1, 0xffffffff])("refuses a length of %i", (length) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(length);
    expect(() => new ViewerMessages().push(head)).toThrow("unreadable");
  });
});
