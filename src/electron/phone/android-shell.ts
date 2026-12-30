import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { killPhoneProcess, startPhoneTool } from "./phone-tools";

/** Typing takes slow phones up to 0.1 s for each character. */
const COMMAND_TIMEOUT_MS = 30_000;

interface Job {
  /** Asked for only when it is this job's turn, so a job can still grow while it waits. */
  command: () => string;
  resolve: (output: string) => void;
  reject: (error: Error) => void;
}

/**
 * One open shell on the phone. Starting a new one for every tap would add about 100 ms to each.
 * Commands run one after the other; `run` answers when its command has ended.
 */
export class AndroidShell {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly jobs: Job[] = [];
  private running?: Job & { timer: ReturnType<typeof setTimeout>; mark: string };
  private output = "";
  private errors = "";
  private count = 0;
  private closed = false;

  constructor(
    adb: string,
    serial: string,
    /** The connection ended by itself, with what adb said about it. */
    private readonly onClosed: (reason: string) => void,
  ) {
    this.child = startPhoneTool(adb, ["-s", serial, "shell", "-T"]);
    this.child.stdout.on("data", (chunk: Buffer) => this.read(chunk.toString("utf8")));
    this.child.stderr.on("data", (chunk: Buffer) => {
      this.errors = (this.errors + chunk.toString()).slice(-1000);
    });
    this.child.on("error", (error) => this.end(error.message));
    this.child.on("close", () => this.end(this.errors.trim()));
  }

  run(command: string | (() => string)): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.closed) return reject(new Error("The phone is not connected."));
      this.jobs.push({
        command: typeof command === "string" ? () => command : command,
        resolve,
        reject,
      });
      this.next();
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    killPhoneProcess(this.child);
    const waiting = this.running ? [this.running, ...this.jobs] : [...this.jobs];
    if (this.running) clearTimeout(this.running.timer);
    this.running = undefined;
    this.jobs.length = 0;
    for (const job of waiting) job.reject(new Error("The phone is not connected."));
  }

  private end(reason: string): void {
    if (this.closed) return;
    this.close();
    this.onClosed(reason);
  }

  private next(): void {
    if (this.running || this.closed) return;
    const job = this.jobs.shift();
    if (!job) return;
    this.count += 1;
    const mark = `cowork-done-${this.count}`;
    this.output = "";
    this.running = {
      ...job,
      mark,
      timer: setTimeout(() => this.end("The phone did not answer in time."), COMMAND_TIMEOUT_MS),
    };
    this.child.stdin.write(`${job.command()}\necho ${mark}\n`);
  }

  private read(text: string): void {
    const job = this.running;
    if (!job) return;
    this.output += text;
    const end = this.output.indexOf(`${job.mark}\n`);
    if (end < 0) {
      this.output = this.output.slice(-100_000);
      return;
    }
    clearTimeout(job.timer);
    this.running = undefined;
    job.resolve(this.output.slice(0, end));
    this.next();
  }
}
