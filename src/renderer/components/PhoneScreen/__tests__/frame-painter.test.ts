import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneFrame } from "../../../../shared/phone-screen";
import { FramePainter } from "../frame-painter";

const decoders: FakeDecoder[] = [];
class FakeDecoder {
  state = "unconfigured";
  chunks: Array<{ type: string; timestamp: number }> = [];
  constructor(
    readonly init: { output: (picture: unknown) => void; error: (error: Error) => void },
  ) {
    decoders.push(this);
  }
  configure = vi.fn(() => {
    this.state = "configured";
  });
  decode = vi.fn((chunk: { type: string; timestamp: number }) => {
    this.chunks.push(chunk);
  });
  close = vi.fn(() => {
    this.state = "closed";
  });
  show(timestamp: number, displayWidth = 720, displayHeight = 1480) {
    const picture = { timestamp, displayWidth, displayHeight, close: vi.fn() };
    this.init.output(picture);
    return picture;
  }
}

const video = (id: number, codec?: string): PhoneFrame => ({
  id,
  kind: "h264",
  key: !!codec,
  ...(codec ? { codec } : {}),
  data: new Uint8Array([id]),
});

describe("drawing a phone's pictures", () => {
  const context = { setTransform: vi.fn(), drawImage: vi.fn() };
  const canvas = { width: 0, height: 0, getContext: () => context };
  const drawn = vi.fn();
  const shapes = vi.fn();
  const createImageBitmap = vi.fn();
  let painter: FramePainter;
  beforeEach(() => {
    vi.clearAllMocks();
    decoders.length = 0;
    vi.stubGlobal("VideoDecoder", FakeDecoder);
    vi.stubGlobal(
      "EncodedVideoChunk",
      class {
        constructor(init: object) {
          Object.assign(this, init);
        }
      },
    );
    vi.stubGlobal("createImageBitmap", createImageBitmap);
    painter = new FramePainter({
      canvas: () => canvas as unknown as HTMLCanvasElement,
      onDrawn: drawn,
      onShape: shapes,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("tells which picture of a recording is on the screen", () => {
    painter.paint(video(1, "avc1.42c02a"));
    painter.paint(video(2));
    expect(decoders[0].configure).toHaveBeenCalledWith({
      codec: "avc1.42c02a",
      optimizeForLatency: true,
    });
    expect(decoders[0].chunks.map(({ type }) => type)).toEqual(["key", "delta"]);
    const picture = decoders[0].show(1);
    expect(drawn.mock.calls).toEqual([[1, false]]);
    expect(picture.close).toHaveBeenCalled();
    decoders[0].show(2);
    expect(shapes.mock.calls).toEqual([[{ width: 720, height: 1480, orientation: 1 }]]);
  });

  it("takes a new decoder for a new recording, and nothing more from the old one", () => {
    painter.paint(video(1, "avc1.42c02a"));
    painter.paint(video(2, "avc1.42c020"));
    expect(decoders[0].close).toHaveBeenCalled();
    decoders[0].show(1);
    expect(drawn).not.toHaveBeenCalled();
    decoders[1].show(2, 1600, 778);
    expect(drawn.mock.calls).toEqual([[2, false]]);
    expect([canvas.width, canvas.height]).toEqual([1600, 778]);
  });

  it("asks once for a fresh start when the video can't be read", () => {
    painter.paint(video(1, "avc1.42c02a"));
    decoders[0].init.error(new Error("bad data"));
    painter.paint(video(2));
    painter.paint(video(3));
    expect(drawn.mock.calls).toEqual([[Number.MAX_SAFE_INTEGER, true]]);
    painter.paint(video(4, "avc1.42c02a"));
    decoders[1].show(4);
    expect(drawn).toHaveBeenLastCalledWith(4, false);
  });

  it("turns a simulator's picture upright", async () => {
    const bitmap = { width: 644, height: 1400, close: vi.fn() };
    createImageBitmap.mockResolvedValue(bitmap);
    painter.paint({ id: 5, kind: "jpeg", orientation: 4, data: new Uint8Array(3) });
    await vi.waitFor(() => expect(drawn).toHaveBeenCalledWith(5, false));
    expect(shapes).toHaveBeenCalledWith({ width: 1400, height: 644, orientation: 4 });
    expect(context.setTransform).toHaveBeenCalledWith(0, -1, 1, 0, 0, 644);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("does nothing any more once it is closed", async () => {
    painter.paint(video(1, "avc1.42c02a"));
    painter.close();
    expect(decoders[0].close).toHaveBeenCalled();
    decoders[0].show(1);
    painter.paint(video(2, "avc1.42c02a"));
    expect(decoders).toHaveLength(1);
    expect(drawn).not.toHaveBeenCalled();
  });

  it("draws pictures in their order, also when the later one is ready first", async () => {
    const ready: Array<(picture: unknown) => void> = [];
    createImageBitmap.mockImplementation(() => new Promise((resolve) => ready.push(resolve)));
    const jpeg = (id: number): PhoneFrame => ({
      id,
      kind: "jpeg",
      orientation: 1,
      data: new Uint8Array([id]),
    });
    const picture = () => ({ width: 603, height: 1311, close: vi.fn() });
    const [older, newer] = [picture(), picture()];
    painter.paint(jpeg(1));
    painter.paint(jpeg(2));
    ready[1](newer);
    ready[0](older);
    await vi.waitFor(() => expect(drawn).toHaveBeenCalledTimes(2));
    expect(context.drawImage.mock.calls.map(([shown]) => shown)).toEqual([older, newer]);
    // A window that was hidden gets a new stream, which counts from the start again.
    const again = picture();
    painter.paint(jpeg(1));
    ready[2](again);
    await vi.waitFor(() => expect(context.drawImage).toHaveBeenLastCalledWith(again, 0, 0));
  });
});
