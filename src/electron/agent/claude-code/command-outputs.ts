/**
 * Reports each command with its own start, output and end. Several can run side by side, so every
 * event names its command.
 */
interface Command {
  command: string;
  cwd: string;
  /** What Claude Code said the command is for. */
  description?: string;
}

export class CommandOutputs {
  private readonly running = new Map<string, Command>();

  constructor(private readonly emit: (payload: Record<string, unknown>) => void) {}

  start(id: string, command: string, cwd: string, description?: string): void {
    if (this.running.has(id)) return;
    this.running.set(id, { command, cwd, description });
    this.send(id, { type: "start", output: `$ ${command}\n` });
  }

  finish(id: string, output: string, success: boolean): void {
    if (!this.running.has(id)) return;
    if (output) this.send(id, { type: success ? "stdout" : "stderr", output });
    const code = success
      ? 0
      : Number(/^Exit code (\d+)|\bexit code (\d+)$/.exec(output)?.slice(1).find(Boolean) ?? 1);
    this.send(id, { type: "end", exitCode: code, success });
    this.running.delete(id);
  }

  /** The command as it was started, while it runs. */
  commandOf(id: string): string | undefined {
    return this.running.get(id)?.command;
  }

  /** The commands that run beside this one. */
  othersThan(id: string): string[] {
    return [...this.running].filter(([other]) => other !== id).map(([, { command }]) => command);
  }

  /** The turn ended, so nothing runs any more. */
  stop(): void {
    for (const id of this.running.keys()) this.send(id, { type: "end", success: false });
    this.running.clear();
  }

  private send(id: string, payload: Record<string, unknown>): void {
    const entry = this.running.get(id);
    if (!entry) return;
    this.emit({
      command: entry.command,
      cwd: entry.cwd,
      ...(entry.description ? { description: entry.description } : {}),
      commandId: id,
      // Claude Code gives its commands no input, and Windows can't tell them apart to stop one.
      acceptsInput: false,
      canStop: process.platform !== "win32",
      ...payload,
    });
  }
}
