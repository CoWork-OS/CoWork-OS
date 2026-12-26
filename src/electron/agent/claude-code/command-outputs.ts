/**
 * Reports each command with its own start, output and end. The task view shows one command after
 * another, so commands that run side by side are reported in turn.
 */
interface Command {
  command: string;
  cwd: string;
  /** Set when it ended while another one was still shown. */
  ended?: { output: string; success: boolean };
}

export class CommandOutputs {
  private readonly running = new Map<string, Command>();
  /** The command the task view shows as running now. */
  private shown: string | undefined;

  constructor(private readonly emit: (payload: Record<string, unknown>) => void) {}

  start(id: string, command: string, cwd: string): void {
    if (this.running.has(id)) return;
    this.running.set(id, { command, cwd });
    this.showNext();
  }

  finish(id: string, output: string, success: boolean): void {
    const entry = this.running.get(id);
    if (!entry) return;
    entry.ended = { output, success };
    if (this.shown === id) this.end(id, entry);
    this.showNext();
  }

  /** The turn ended, so nothing runs any more. */
  stop(): void {
    const entry = this.shown ? this.running.get(this.shown) : undefined;
    this.running.clear();
    this.shown = undefined;
    if (entry) this.emit({ command: entry.command, cwd: entry.cwd, type: "end", success: false });
  }

  private showNext(): void {
    while (!this.shown) {
      const next = this.running.entries().next().value;
      if (!next) return;
      const [id, entry] = next;
      this.shown = id;
      const { command, cwd } = entry;
      this.emit({ command, cwd, type: "start", output: `$ ${command}\n` });
      if (entry.ended) this.end(id, entry);
    }
  }

  private end(id: string, { command, cwd, ended }: Command): void {
    if (!ended) return;
    const { output, success } = ended;
    if (output) this.emit({ command, cwd, type: success ? "stdout" : "stderr", output });
    const code = success ? 0 : Number(/^Exit code (\d+)/.exec(output)?.[1] ?? 1);
    this.emit({ command, cwd, type: "end", exitCode: code, success });
    this.running.delete(id);
    this.shown = undefined;
  }
}
