import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { vi } from "vitest";

/** A child process that does nothing by itself. The test plays the program. */
export class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  /** No system has a process with this number, so the real `kill` finds nothing. */
  readonly pid = 999_999_999;
  exitCode: number | null = null;
  signalCode: string | null = null;
  readonly unref = vi.fn();
  readonly kill = vi.fn(() => {
    this.end(null);
    return true;
  });
  written = "";

  constructor(
    readonly file: string,
    readonly args: string[],
    readonly options: Record<string, unknown>,
  ) {
    super();
    this.stdin.on("data", (chunk: Buffer) => {
      this.written += chunk.toString();
    });
  }

  /** What was written since the last time. */
  take(): string {
    const written = this.written;
    this.written = "";
    return written;
  }

  end(code: number | null = 0): void {
    if (this.exitCode !== null || this.signalCode !== null) return;
    if (code === null) this.signalCode = "SIGKILL";
    else this.exitCode = code;
    this.emit("exit", code, this.signalCode);
    this.emit("close", code, this.signalCode);
  }

  get running(): boolean {
    return this.exitCode === null && this.signalCode === null;
  }
}

/** For `vi.mock("node:child_process")`: every program that was started, and what answers it. */
export function fakeTools() {
  const children: FakeChild[] = [];
  const tools = {
    children,
    /** Answers a program that ends by itself: its output, or null to leave it running. */
    answer: (_file: string, _args: string[]): string | null => null,
    /** Sees every program before anything is written to it. */
    started: (_child: FakeChild): void => {},
    running: () => children.filter((child) => child.running),
    spawn: vi.fn((file: string, args: string[], options: Record<string, unknown>) => {
      const child = new FakeChild(file, args, options);
      children.push(child);
      tools.started(child);
      const output = tools.answer(file, args);
      if (output !== null)
        setImmediate(() => {
          child.stdout.write(output);
          setImmediate(() => child.end(0));
        });
      return child;
    }),
  };
  return tools;
}

/** Lets streams and promises go on. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
}
