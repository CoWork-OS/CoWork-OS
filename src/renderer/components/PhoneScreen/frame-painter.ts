import type { PhoneFrame, PhoneOrientation } from "../../../shared/phone-screen";
import { shownShape, turnUpright, type PhoneShape } from "./phone-geometry";

interface PainterOptions {
  canvas: () => HTMLCanvasElement | null;
  /** The picture is on the screen, or could not be read. */
  onDrawn: (frameId: number, failed: boolean) => void;
  onShape: (shape: PhoneShape) => void;
}

/**
 * Draws a phone's pictures as they come. It does not wait for the next screen refresh: the browser
 * shows only the newest one anyway, and a window in the background would never answer.
 */
export class FramePainter {
  private decoder?: VideoDecoder;
  private shape?: PhoneShape;
  /** The JPEG before. Two are read at once, and the later one can be ready first. */
  private before: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(private readonly options: PainterOptions) {}

  paint(frame: PhoneFrame): void {
    if (this.closed) return;
    if (frame.kind === "jpeg") this.before = this.paintJpeg(frame, this.before);
    else this.decode(frame);
  }

  close(): void {
    this.closed = true;
    this.stopDecoder();
  }

  private async paintJpeg(
    frame: Extract<PhoneFrame, { kind: "jpeg" }>,
    before: Promise<void>,
  ): Promise<void> {
    try {
      const [picture] = await Promise.all([
        createImageBitmap(
          new Blob([frame.data as Uint8Array<ArrayBuffer>], { type: "image/jpeg" }),
        ),
        before,
      ]);
      this.draw(picture, picture.width, picture.height, frame.orientation);
      picture.close();
      this.drawn(frame.id, false);
    } catch {
      this.drawn(frame.id, true);
    }
  }

  private decode(frame: Extract<PhoneFrame, { kind: "h264" }>): void {
    try {
      if (frame.codec) this.startDecoder(frame.codec);
      // Without a decoder this is the rest of a recording that failed. A new one is on its way.
      this.decoder?.decode(
        new EncodedVideoChunk({
          type: frame.key ? "key" : "delta",
          // The decoder hands this back with the picture, which says what was drawn.
          timestamp: frame.id,
          data: frame.data as Uint8Array<ArrayBuffer>,
        }),
      );
    } catch {
      this.fail(frame.id);
    }
  }

  private startDecoder(codec: string): void {
    this.stopDecoder();
    const decoder = new VideoDecoder({
      output: (picture) => {
        if (this.decoder === decoder) {
          this.draw(picture, picture.displayWidth, picture.displayHeight, 1);
          this.drawn(picture.timestamp, false);
        }
        picture.close();
      },
      error: () => {
        if (this.decoder === decoder) this.fail(Number.MAX_SAFE_INTEGER);
      },
    });
    this.decoder = decoder;
    decoder.configure({ codec, optimizeForLatency: true });
  }

  private fail(frameId: number): void {
    this.stopDecoder();
    this.drawn(frameId, true);
  }

  private stopDecoder(): void {
    const decoder = this.decoder;
    this.decoder = undefined;
    if (decoder && decoder.state !== "closed") decoder.close();
  }

  private drawn(frameId: number, failed: boolean): void {
    if (!this.closed) this.options.onDrawn(frameId, failed);
  }

  private draw(
    picture: CanvasImageSource,
    width: number,
    height: number,
    orientation: PhoneOrientation,
  ): void {
    const canvas = this.options.canvas();
    const context = canvas?.getContext("2d", { alpha: false });
    if (!canvas || !context || this.closed) return;
    const shape = shownShape(width, height, orientation);
    if (canvas.width !== shape.width) canvas.width = shape.width;
    if (canvas.height !== shape.height) canvas.height = shape.height;
    turnUpright(context, shape);
    context.drawImage(picture, 0, 0);
    if (
      this.shape?.width !== shape.width ||
      this.shape.height !== shape.height ||
      this.shape.orientation !== orientation
    ) {
      this.shape = shape;
      this.options.onShape(shape);
    }
  }
}
