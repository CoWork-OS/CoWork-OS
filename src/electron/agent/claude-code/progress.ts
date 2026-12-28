/**
 * What Claude Code is doing between two finished messages: its reasoning, the answer as it is
 * written, or the file it is writing. A long step sends nothing else for minutes. This is only
 * shown while it happens; it is not saved and decides nothing.
 */
import * as path from "node:path";
import { redactForHistory } from "./process";

const FIRST_MS = 200;
const UPDATE_MS = 500;
/** Reasoning can stay hidden, so the time that passed is shown again now and then. */
const TICK_MS = 5_000;
/** A short pause between two steps is not worth a line. */
const WAIT_MS = 2_000;
const MAX_SHOWN_CHARS = 20_000;
const MAX_NAME_CHARS = 60;

/** A command that goes on while the model waits for it. */
export interface BackgroundCommand {
  /** What it is for, in the model's words, or the command itself. */
  name: string;
  /** When it last wrote something, if that is known. */
  lastOutputAt: () => number | undefined;
}

type Block =
  | { kind: "thinking" | "text"; text: string; since: number }
  | { kind: "tool"; tool: string; head: string; lines: number; since: number }
  | { kind: "commands"; commands: BackgroundCommand[]; since: number };

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const string = (value: unknown): string => (typeof value === "string" ? value : "");

function elapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

/** One short line that names a command. */
function shortName(name: string): string {
  const line = redactForHistory(name, 2_000).replace(/\s+/g, " ").trim();
  return line.length > MAX_NAME_CHARS ? `${line.slice(0, MAX_NAME_CHARS - 1).trimEnd()}…` : line;
}

/** The file named at the start of a tool's input, which is still incomplete JSON. */
function fileNameIn(head: string): string {
  const match = /"(?:file_path|notebook_path)"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(head);
  if (!match) return "";
  try {
    return path.basename(JSON.parse(match[1]) as string);
  } catch {
    return "";
  }
}

export class ClaudeCodeProgress {
  private block: Block | undefined;
  private lastShown = 0;
  /** The next update, or the next tick when nothing new has come. */
  private timer: NodeJS.Timeout | undefined;
  private updating = false;

  constructor(private readonly emit: (payload: Record<string, unknown>) => void) {}

  /**
   * It is the model's turn. Nothing may arrive for minutes, not even the start of a block, so
   * the wait itself is shown.
   */
  waiting(): void {
    this.clear();
    this.block = { kind: "thinking", text: "", since: Date.now() };
    this.timer = setTimeout(() => this.show(), WAIT_MS);
  }

  /** The model is done for now, and commands it started in the background still run. */
  waitingForCommands(commands: BackgroundCommand[]): void {
    const since = this.block?.kind === "commands" ? this.block.since : Date.now();
    this.clear();
    this.block = { kind: "commands", commands, since };
    this.timer = setTimeout(() => this.show(), WAIT_MS);
  }

  /** One event of the model's stream, as Claude Code passes it on. */
  observe(raw: unknown, toolRuns = false): void {
    const event = record(raw);
    if (event.type === "content_block_start") {
      const block = record(event.content_block);
      const since = Date.now();
      if (block.type === "tool_use") {
        this.block = { kind: "tool", tool: string(block.name), head: "", lines: 0, since };
      } else if (block.type === "text") {
        this.block = { kind: "text", text: string(block.text), since };
      } else {
        // The wait before it belongs to the same reasoning.
        const from = this.block?.kind === "thinking" ? this.block.since : since;
        this.block = { kind: "thinking", text: string(block.thinking), since: from };
      }
      this.schedule();
    } else if (event.type === "content_block_delta" && this.block) {
      if (this.block.kind === "commands") return;
      const delta = record(event.delta);
      if (this.block.kind === "tool") {
        const piece = string(delta.partial_json);
        if (this.block.head.length < 4_000) this.block.head += piece;
        // A line break inside a JSON string.
        this.block.lines += piece.split("\\n").length - 1;
      } else {
        const text = this.block.text + (string(delta.text) || string(delta.thinking));
        this.block.text = text.slice(-MAX_SHOWN_CHARS);
      }
      this.schedule();
    } else if (event.type === "content_block_stop") {
      // The end of a tool call arrives after the call itself, when the tool already runs.
      if (toolRuns) this.clear();
      else this.waiting();
    }
  }

  /** The finished message says it now, or the turn ended. */
  clear(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.updating = false;
    this.block = undefined;
  }

  private schedule(): void {
    if (this.updating) return;
    this.updating = true;
    clearTimeout(this.timer);
    this.timer = setTimeout(
      () => this.show(),
      // What is over in a moment is not worth a line, and could arrive together with its end.
      Math.max(FIRST_MS, this.lastShown + UPDATE_MS - Date.now()),
    );
  }

  private show(): void {
    this.updating = false;
    const { block } = this;
    if (!block) return;
    const written =
      block.kind === "tool" || block.kind === "commands"
        ? ""
        : redactForHistory(block.text, MAX_SHOWN_CHARS).trim();
    const waited = Date.now() - block.since;
    if (block.kind === "thinking" && !written && waited < WAIT_MS) {
      this.timer = setTimeout(() => this.show(), WAIT_MS - waited);
      return;
    }
    this.lastShown = Date.now();
    this.timer = setTimeout(() => this.show(), TICK_MS);
    this.emit({
      text: written || this.describe(block),
      streaming: true,
      ...(block.kind === "thinking" ? { reasoning: true } : {}),
      // CoWork's own line about what is going on, not the model's words.
      ...(written ? {} : { activity: true }),
    });
  }

  private describe(block: Block): string {
    const time = elapsed(Date.now() - block.since);
    if (block.kind === "commands") {
      const { commands } = block;
      const name = shortName(commands[0]?.name ?? "");
      const what = commands.length === 1 ? "a command" : `${commands.length} commands`;
      const more = commands.length > 1 ? ` and ${commands.length - 1} more` : "";
      // A long wait looks stuck, so it says whether anything still happens.
      const outputs = commands.map((command) => command.lastOutputAt() ?? 0);
      const latest = Math.max(0, ...outputs);
      const output = latest ? `, last output ${elapsed(Math.max(0, Date.now() - latest))} ago` : "";
      return `Waiting for ${what} to finish${name ? `: ${name}${more}` : ""} (${time}${output})`;
    }
    if (block.kind !== "tool") return `Thinking for ${time}`;
    if (["Write", "Edit", "NotebookEdit"].includes(block.tool)) {
      const name = fileNameIn(block.head);
      const count = block.lines > 0 ? `, ${block.lines} lines so far` : "";
      return `Writing ${name || "a file"}${count} (${time})`;
    }
    return `Preparing the next action (${time})`;
  }
}
