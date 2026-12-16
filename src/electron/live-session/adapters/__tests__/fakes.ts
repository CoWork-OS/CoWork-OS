import { EventEmitter } from "node:events";
import type { LiveAdapterEvent, LiveFrame, WebSocketLike } from "../types";

/** Provider JSON as the tests read it: any property path is allowed. */
export type Loose = { [key: string]: Loose };

/** In-memory WebSocket: records sent JSON and lets tests play the provider. */
export class FakeSocket extends EventEmitter implements WebSocketLike {
  readyState = 0;
  bufferedAmount = 0;
  readonly sent: Record<string, unknown>[] = [];
  closeCalls = 0;

  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {
    super();
  }

  send(data: string): void {
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.closeCalls++;
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.emit("open");
  }

  receive(message: unknown, binary = false): void {
    const text = JSON.stringify(message);
    this.emit("message", binary ? Buffer.from(text) : text, binary);
  }

  ofType(type: string): Record<string, unknown>[] {
    return this.sent.filter((message) => message.type === type);
  }
}

export function socketFactory() {
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    create: (url: string, headers: Record<string, string>) => {
      const socket = new FakeSocket(url, headers);
      sockets.push(socket);
      return socket;
    },
    get socket(): FakeSocket {
      return sockets[sockets.length - 1];
    },
  };
}

export function recorder() {
  const events: LiveAdapterEvent[] = [];
  return {
    events,
    onEvent: (event: LiveAdapterEvent) => events.push(event),
    ofType<T extends LiveAdapterEvent["type"]>(type: T) {
      return events.filter(
        (event): event is Extract<LiveAdapterEvent, { type: T }> => event.type === type,
      );
    },
  };
}

export function jpegFrame(size = 64, reason: LiveFrame["reason"] = "change"): LiveFrame {
  const jpeg = Buffer.alloc(size, 7);
  jpeg[0] = 0xff;
  jpeg[1] = 0xd8;
  jpeg[2] = 0xff;
  return { jpeg, width: 800, height: 600, capturedAt: 1, reason };
}

/** PCM16 mono sine tone. */
export function tone(ms: number, sampleRate: number, amplitude = 8000): Buffer {
  const samples = Math.round((sampleRate * ms) / 1000);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++)
    pcm.writeInt16LE(Math.round(amplitude * Math.sin((2 * Math.PI * 220 * i) / sampleRate)), i * 2);
  return pcm;
}

export function silence(ms: number, sampleRate: number): Buffer {
  return Buffer.alloc(Math.round((sampleRate * ms) / 1000) * 2);
}

/** Feed audio in 20 ms chunks, like a microphone would. */
export function feed(send: (pcm: Buffer) => void, pcm: Buffer, sampleRate: number): void {
  const chunk = Math.round(sampleRate * 0.02) * 2;
  for (let offset = 0; offset < pcm.length; offset += chunk)
    send(pcm.subarray(offset, offset + chunk));
}

export const flush = () => new Promise((resolve) => setImmediate(resolve));
