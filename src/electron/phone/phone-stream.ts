import type {
  PhoneFailure,
  PhoneFrame,
  PhoneInput,
  PhoneInputResult,
} from "../../shared/phone-screen";

export type StreamEnd =
  /** The phone was turned off. */
  | { kind: "off" }
  /** The connection broke. The list of phones knows why. */
  | { kind: "lost" }
  | { kind: "failed"; reason: PhoneFailure; detail?: string };

export interface StreamListener {
  frame(frame: PhoneFrame): void;
  /** Once, and never after `stop`. */
  ended(end: StreamEnd): void;
}

/** The running picture of one phone, and the way to its screen and keys. */
export interface PhoneStream {
  /** The window has shown this frame and the ones before it, or could not read it. */
  drawn(frameId: number, failed: boolean): void;
  resize(side: number): void;
  input(input: PhoneInput): Promise<PhoneInputResult>;
  /** The whole screen as a PNG. */
  picture(): Promise<Buffer>;
  /** Ends every process of the stream. */
  stop(): void;
}
