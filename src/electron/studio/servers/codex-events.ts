/**
 * Reads `codex exec --json`: one JSON object per line
 * (learn.chatgpt.com/docs/non-interactive-mode). An item is reported when it starts, sometimes
 * while it grows, and when it is complete; unknown items and events are passed over.
 */
import type { StudioTurnEvent } from "../../../shared/studio";
import {
  commandSummary,
  count,
  fields,
  lastLine,
  list,
  longText,
  oneLine,
  parseLine,
  shownPath,
  str,
  thinkingText,
  type Fields,
  type TurnFacts,
  type TurnReader,
} from "./turn-events";

/** Name and summary of an item that is a step, or null when it is not one. */
function describeItem(item: Fields, folder: string | undefined): [string, string] | null {
  switch (item.type) {
    case "command_execution":
      return ["Command", commandSummary(str(item.command))];
    case "file_change": {
      const changes = list(item.changes);
      const names = changes.slice(0, 3).map((change) => shownPath(str(change.path), folder));
      const more = changes.length > 3 ? ` and ${changes.length - 3} more` : "";
      const made = changes.length > 0 && changes.every((change) => change.kind === "add");
      return [made ? "Write" : "Edit", oneLine(`${names.join(", ")}${more}`)];
    }
    case "mcp_tool_call":
      return [
        `${str(item.server) || "tool"}: ${str(item.tool)}`.slice(0, 80),
        oneLine(
          str(Object.values(fields(item.arguments)).find((value) => typeof value === "string")),
        ),
      ];
    case "web_search":
      return ["Web search", oneLine(str(item.query))];
    case "collab_tool_call":
      return ["Helper", oneLine(str(item.prompt) || str(item.tool))];
    default:
      return null;
  }
}

function describeEnd(item: Fields): { ok: boolean; summary: string } {
  const status = str(item.status);
  const exitCode = typeof item.exit_code === "number" ? item.exit_code : undefined;
  const ok = status !== "failed" && status !== "declined" && !(exitCode && exitCode !== 0);
  if (status === "declined") return { ok, summary: "Not allowed with this agent's access." };
  const output = lastLine(str(item.aggregated_output));
  if (item.type === "command_execution" && !ok) {
    return { ok, summary: `${output}${output ? " " : ""}(exit code ${exitCode ?? "unknown"})` };
  }
  return { ok, summary: output || oneLine(str(fields(item.error).message)) };
}

export class CodexEvents implements TurnReader {
  readonly facts: TurnFacts = { finished: false };
  private started = new Map<string, string>();
  private missingHost = false;
  private usedWorkspace = false;
  /** Answers and reasoning that are still growing, by item. */
  private growing = new Map<string, { type: "text" | "thinking"; text: string }>();
  private plan = "";
  private lastNotice = "";

  constructor(private readonly folder?: string) {}

  /** After a restart the next line may finish a command whose start is already on disk. */
  restore(events: readonly StudioTurnEvent[]): void {
    for (const event of events) {
      if (event.type === "notice") this.checkHost(event.text);
      if (event.type === "tool_done" && event.ok) this.recordSuccess(event.id);
      if (event.type === "tool") {
        this.started.set(event.id, event.name);
        if (event.name === "Plan") this.plan = event.summary;
      }
    }
  }

  // A standalone Codex binary may finish a text reply with exit 0 even though
  // its code-mode host never started. Only trust a diagnostic from the CLI.
  private checkHost(message: string): void {
    if (
      /^Code Mode is unavailable/i.test(message) &&
      /codex-code-mode-host.*host executable was not found/i.test(message)
    ) {
      this.missingHost = true;
    }
  }

  private recordSuccess(id: string): void {
    const name = this.started.get(id);
    if (name === "Command" || name === "Write" || name === "Edit") this.usedWorkspace = true;
  }

  line(text: string): StudioTurnEvent[] {
    const event = parseLine(text);
    if (!event) return [];
    switch (event.type) {
      case "thread.started":
        this.facts.sessionId = str(event.thread_id) || this.facts.sessionId;
        return [];
      case "turn.started":
        if (this.facts.finished) {
          this.missingHost = false;
          this.usedWorkspace = false;
        }
        this.facts.finished = false;
        this.facts.problem = undefined;
        return [];
      case "turn.completed":
        this.facts.finished = true;
        this.facts.problem =
          this.missingHost && !this.usedWorkspace
            ? "Codex could not run commands. Install the matching codex-code-mode-host on the server and check the conversation before retrying."
            : undefined;
        this.addUsage(fields(event.usage));
        return this.flush();
      case "turn.failed":
        this.facts.finished = true;
        this.facts.problem = oneLine(this.message(event), 600) || "It gave no reason.";
        return this.flush();
      case "error":
        return this.trouble(this.message(event));
      case "item.started":
      case "item.updated":
      case "item.completed":
        return this.item(fields(event.item), event.type === "item.completed");
      default:
        return [];
    }
  }

  flush(): StudioTurnEvent[] {
    const events = [...this.growing.values()].flatMap((item) => this.written(item));
    this.growing.clear();
    return events;
  }

  private written(item: { type: "text" | "thinking"; text: string }): StudioTurnEvent[] {
    const text = item.type === "text" ? longText(item.text) : thinkingText(item.text);
    return text ? [{ type: item.type, text }] : [];
  }

  private message(event: Fields): string {
    const text = str(fields(event.error).message) || str(event.message);
    // An answer of the service is sometimes passed on as JSON inside the text.
    const inner = parseLine(text);
    return inner ? str(fields(inner.error).message) || str(inner.detail) || text : text;
  }

  /** `error` also reports lost connections it recovers from; only `turn.failed` ends a turn. */
  private trouble(message: string): StudioTurnEvent[] {
    this.checkHost(message);
    const text = oneLine(message, 400);
    // Without "turn.failed" this is the best explanation there is when the program stops.
    if (text) this.facts.problem = text;
    const same = text.replace(/\d+/g, "#");
    if (!text || same === this.lastNotice) return [];
    this.lastNotice = same;
    return [{ type: "notice", text }];
  }

  private item(item: Fields, complete: boolean): StudioTurnEvent[] {
    const id = str(item.id);
    if (!id) return [];
    if (item.type === "agent_message" || item.type === "reasoning") {
      const type = item.type === "agent_message" ? "text" : "thinking";
      if (!complete) {
        this.growing.set(id, { type, text: str(item.text) });
        return [];
      }
      const grown = this.growing.get(id)?.text ?? "";
      this.growing.delete(id);
      return this.written({ type, text: str(item.text) || grown });
    }
    if (item.type === "todo_list") return this.todo(id, list(item.items));
    if (item.type === "error") return this.warning(str(item.message));
    const step = describeItem(item, this.folder);
    if (!step) return [];
    const events: StudioTurnEvent[] = [];
    if (!this.started.has(id)) {
      this.started.set(id, step[0]);
      events.push({ type: "tool", id, name: step[0], summary: step[1] });
    }
    if (complete) {
      const { ok, summary } = describeEnd(item);
      if (ok) this.recordSuccess(id);
      events.push({ type: "tool_done", id, ok, ...(summary ? { summary } : {}) });
    }
    return events;
  }

  /** An item of this kind is a warning; the turn goes on. */
  private warning(message: string): StudioTurnEvent[] {
    this.checkHost(message);
    const text = oneLine(message, 400);
    return text ? [{ type: "notice", text }] : [];
  }

  private todo(id: string, items: Fields[]): StudioTurnEvent[] {
    const done = items.filter((entry) => entry.completed === true).length;
    const next = items.find((entry) => entry.completed !== true);
    const summary = oneLine(`${done} of ${items.length} done${next ? `: ${str(next.text)}` : ""}`);
    if (summary === this.plan) return [];
    this.plan = summary;
    // The list is one item that changes; every state of it is a row that is already over.
    const row = `${id}-${done}-${items.length}`;
    return [
      { type: "tool", id: row, name: "Plan", summary },
      { type: "tool_done", id: row, ok: true },
    ];
  }

  private addUsage(usage: Fields): void {
    const add = (before: number | undefined, value: unknown) => {
      const more = count(value);
      return more === undefined ? before : (before ?? 0) + more;
    };
    const inputTokens = add(this.facts.usage?.inputTokens, usage.input_tokens);
    const outputTokens = add(this.facts.usage?.outputTokens, usage.output_tokens);
    this.facts.usage = {
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      turns: (this.facts.usage?.turns ?? 0) + 1,
    };
  }
}
