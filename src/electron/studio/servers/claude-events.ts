/**
 * Reads `claude -p --output-format stream-json --verbose`: one JSON object per line. The shapes
 * are the documented ones (code.claude.com/docs/en/headless); anything else is passed over, so a
 * newer version of the program on the server does not stop a turn from being shown.
 */
import type { StudioTurnEvent } from "../../../shared/studio";
import {
  count,
  fields,
  lastLine,
  list,
  longText,
  oneLine,
  commandSummary,
  parseLine,
  shownPath,
  str,
  thinkingText,
  type Fields,
  type TurnFacts,
  type TurnReader,
} from "./turn-events";

const SIGNED_OUT = new Set(["authentication_failed", "oauth_org_not_allowed"]);

/** What a tool does and with what, for a row in the conversation. */
function describeTool(name: string, input: Fields, folder?: string): [string, string] {
  const file = str(input.file_path) || str(input.notebook_path) || str(input.path);
  switch (name) {
    case "Bash":
      return ["Command", commandSummary(str(input.command))];
    case "Read":
      return ["Read", shownPath(file, folder)];
    case "Write":
      return ["Write", shownPath(file, folder)];
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return ["Edit", shownPath(file, folder)];
    case "Glob":
    case "Grep":
      return ["Search", oneLine(str(input.pattern))];
    case "WebFetch":
      return ["Web", oneLine(str(input.url))];
    case "WebSearch":
      return ["Web search", oneLine(str(input.query))];
    case "TodoWrite": {
      const todos = list(input.todos);
      const current = todos.find((todo) => todo.status === "in_progress");
      const done = todos.filter((todo) => todo.status === "completed").length;
      const step = str(current?.activeForm) || str(current?.content);
      return ["Plan", oneLine(`${done} of ${todos.length} done${step ? `: ${step}` : ""}`)];
    }
    case "Agent":
    case "Task":
      return ["Helper", oneLine(str(input.description) || str(input.prompt))];
    default: {
      const first = Object.values(input).find((value) => typeof value === "string" && value.trim());
      const external = /^mcp__(.+?)__(.+)$/.exec(name);
      return [external ? `${external[1]}: ${external[2]}` : name.slice(0, 80), oneLine(str(first))];
    }
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  return list(content)
    .map((part) => str(part.text))
    .join("\n");
}

export class ClaudeEvents implements TurnReader {
  readonly facts: TurnFacts = { finished: false };
  private folder: string | undefined;
  /** Pieces of a message that is still being written, by block. */
  private pieces = new Map<number, { type: "text" | "thinking"; text: string }>();
  /** Refused steps already reported, so one refusal is one line. */
  private refused = new Set<string>();
  private warnedOfLimit = false;

  line(text: string): StudioTurnEvent[] {
    const message = parseLine(text);
    if (!message) return [];
    if (message.type === "assistant") return this.assistant(message);
    if (message.type === "user") return this.toolResults(message);
    if (message.type === "stream_event") return this.piece(message);
    if (message.type === "result") return this.result(message);
    if (message.type === "rate_limit_event") return this.limit(fields(message.rate_limit_info));
    if (message.type === "system") return this.system(message);
    return [];
  }

  flush(): StudioTurnEvent[] {
    const events = [...this.pieces.values()].flatMap((piece) => this.written(piece));
    this.pieces.clear();
    return events;
  }

  private written(piece: { type: "text" | "thinking"; text: string }): StudioTurnEvent[] {
    const text = piece.type === "text" ? longText(piece.text) : thinkingText(piece.text);
    return text ? [{ type: piece.type, text }] : [];
  }

  private system(message: Fields): StudioTurnEvent[] {
    switch (message.subtype) {
      case "init":
        this.facts.sessionId = str(message.session_id) || this.facts.sessionId;
        this.folder = str(message.cwd) || this.folder;
        return [];
      case "api_retry": {
        const attempt = count(message.attempt) ?? 1;
        if (attempt !== 1 && attempt % 5 !== 0) return [];
        const why = str(message.error).replaceAll("_", " ");
        const most = count(message.max_retries);
        return [
          {
            type: "notice",
            text: `No answer from the model${why ? ` (${oneLine(why, 80)})` : ""}. Trying again, attempt ${attempt}${most ? ` of ${most}` : ""}.`,
          },
        ];
      }
      case "permission_denied":
        return this.refusal(
          str(message.tool_use_id),
          str(message.tool_name),
          fields(message.tool_input),
        );
      case "compact_boundary":
        return [{ type: "notice", text: "The conversation got long and was summarized." }];
      default:
        return [];
    }
  }

  private refusal(id: string, tool: string, input: Fields): StudioTurnEvent[] {
    const key = id || `${tool} ${JSON.stringify(input).slice(0, 500)}`;
    if (!tool || this.refused.has(key)) return [];
    this.refused.add(key);
    const [name, summary] = describeTool(tool, input, this.folder);
    return [
      {
        type: "notice",
        text: `Not allowed with this agent's access: ${name}${summary ? ` ${summary}` : ""}. An agent with full access can do it.`,
      },
    ];
  }

  private assistant(message: Fields): StudioTurnEvent[] {
    const blocks = list(fields(message.message).content);
    // Helpers the agent starts show their steps; their words are for the agent, not the person.
    const helper = Boolean(message.parent_tool_use_id);
    const error = str(message.error);
    if (error) {
      const text = blocks.map((block) => str(block.text)).join("\n");
      this.facts.problem = oneLine(text, 600) || error.replaceAll("_", " ");
      this.facts.problemKind = SIGNED_OUT.has(error)
        ? "signed_out"
        : error === "rate_limit"
          ? "limit"
          : undefined;
      if (!helper) this.pieces.clear();
      return [];
    }
    if (blocks.length > 0 && !helper) {
      // It went on, so an earlier problem no longer decides how the turn ended.
      this.facts.problem = undefined;
      this.facts.problemKind = undefined;
    }
    const events: StudioTurnEvent[] = [];
    for (const block of blocks) {
      if (block.type === "text" && !helper) {
        this.forget("text");
        events.push(...this.written({ type: "text", text: str(block.text) }));
      } else if (block.type === "thinking" && !helper) {
        this.forget("thinking");
        events.push(...this.written({ type: "thinking", text: str(block.thinking) }));
      } else if (
        (block.type === "tool_use" || block.type === "server_tool_use") &&
        str(block.id) &&
        str(block.name)
      ) {
        const [name, summary] = describeTool(str(block.name), fields(block.input), this.folder);
        events.push({ type: "tool", id: str(block.id), name, summary });
      }
    }
    return events;
  }

  /** The finished block says it now; its pieces must not appear a second time. */
  private forget(type: "text" | "thinking"): void {
    for (const [index, piece] of this.pieces) {
      if (piece.type !== type) continue;
      this.pieces.delete(index);
      return;
    }
  }

  private toolResults(message: Fields): StudioTurnEvent[] {
    return list(fields(message.message).content)
      .filter((block) => block.type === "tool_result" && str(block.tool_use_id))
      .map((block) => {
        const ok = block.is_error !== true;
        const text = resultText(block.content);
        const summary = ok ? lastLine(text) : oneLine(text.replace(/<\/?tool_use_error>/g, ""));
        return {
          type: "tool_done",
          id: str(block.tool_use_id),
          ok,
          ...(summary ? { summary } : {}),
        };
      });
  }

  private piece(message: Fields): StudioTurnEvent[] {
    if (message.parent_tool_use_id) return [];
    const event = fields(message.event);
    if (event.type === "message_start") {
      // What is left of a message that broke off is all there will ever be of it.
      return this.flush();
    }
    const index = count(event.index);
    if (index === undefined) return [];
    if (event.type === "content_block_start") {
      const block = fields(event.content_block);
      if (block.type === "text" || block.type === "thinking") {
        this.pieces.set(index, {
          type: block.type,
          text: str(block.type === "text" ? block.text : block.thinking),
        });
      }
    } else if (event.type === "content_block_delta") {
      const piece = this.pieces.get(index);
      const delta = fields(event.delta);
      if (piece && piece.text.length < 100_000) {
        piece.text += str(piece.type === "text" ? delta.text : delta.thinking);
      }
    }
    return [];
  }

  private limit(info: Fields): StudioTurnEvent[] {
    const raw = count(info.resetsAt);
    // Ten digits are seconds, thirteen are milliseconds; the unit is not documented.
    const resetsAt = raw && (raw < 1e11 ? raw * 1000 : raw);
    if (info.status === "rejected") {
      this.facts.limitResetsAt = resetsAt || undefined;
      return [];
    }
    if (info.status !== "allowed_warning" || this.warnedOfLimit) return [];
    this.warnedOfLimit = true;
    return [{ type: "notice", text: "This account is close to its usage limit." }];
  }

  private result(message: Fields): StudioTurnEvent[] {
    const events = list(message.permission_denials).flatMap((denial) =>
      this.refusal(str(denial.tool_use_id), str(denial.tool_name), fields(denial.tool_input)),
    );
    this.facts.finished = true;
    this.facts.sessionId = str(message.session_id) || this.facts.sessionId;
    const usage = fields(message.usage);
    const input = [
      usage.input_tokens,
      usage.cache_creation_input_tokens,
      usage.cache_read_input_tokens,
    ].map(count);
    const inputTokens = input.some((value) => value !== undefined)
      ? input.reduce<number>((sum, value) => sum + (value ?? 0), 0)
      : undefined;
    const outputTokens = count(usage.output_tokens);
    const costUsd = count(message.total_cost_usd);
    const turns = count(message.num_turns);
    this.facts.usage = {
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
      ...(turns !== undefined ? { turns } : {}),
    };
    if (message.is_error === true || str(message.subtype).startsWith("error_")) {
      const errors = Array.isArray(message.errors) ? message.errors.map(str).filter(Boolean) : [];
      const reason =
        message.subtype === "error_max_turns"
          ? "It reached its limit of steps for one turn."
          : message.subtype === "error_max_budget_usd"
            ? "It reached its cost limit for one turn."
            : oneLine(str(message.result) || errors.join(" "), 600);
      this.facts.problem = reason || this.facts.problem || "It gave no reason.";
    } else {
      this.facts.problem = undefined;
      this.facts.problemKind = undefined;
    }
    return [...this.flush(), ...events];
  }
}
