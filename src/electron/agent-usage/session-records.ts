/**
 * Takes the token counts out of one line of a Claude Code or Codex session file. Nothing that was
 * said in a session leaves these functions.
 */
import { calculateCost, isModelPriced } from "../agent/llm/pricing";

export interface UsageEntry {
  /** The provider's id for the answer, so a copy of it in another file is counted once. */
  id: string;
  at: number;
  model: string;
  /** Includes `cached`. */
  input: number;
  cached: number;
  output: number;
  /** Null when the price is unknown. */
  cost: number | null;
}

/** What is known about a session file so far. It carries over to the lines written later. */
export interface SessionRecord {
  session?: string;
  /** Ids the session may be known by elsewhere. */
  ids: string[];
  folder?: string;
  model?: string;
  entries: Map<string, UsageEntry>;
  /** Codex's running total after its last answer. */
  total?: number;
  /** An answer that was counted from its own record and is about to be reported again. */
  counted?: number;
}

export const newSessionRecord = (): SessionRecord => ({ ids: [], entries: new Map() });

const MAX_MODEL_NAME = 80;
const UNKNOWN_MODEL = "Unknown model";

type Fields = Record<string, unknown>;

const fields = (value: unknown): Fields | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Fields) : undefined;

const count = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

const string = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined;

function parse(line: Buffer): Fields | undefined {
  try {
    return fields(JSON.parse(line.toString("utf8")));
  } catch {
    return undefined;
  }
}

function modelName(value: unknown): string {
  const name = string(value)
    ?.replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  return name ? name.slice(0, MAX_MODEL_NAME) : UNKNOWN_MODEL;
}

const ASSISTANT = Buffer.from('"type":"assistant"');
const USAGE = Buffer.from('"usage":');

/** Claude Code writes an answer once per part of it, each time with the usage of the whole. */
export function readClaudeLine(line: Buffer, record: SessionRecord): void {
  if (!line.includes(USAGE) || !line.includes(ASSISTANT)) return;
  const found = parse(line);
  const message = fields(found?.message);
  const usage = fields(message?.usage);
  const id = string(message?.id);
  const at = Date.parse(String(found?.timestamp));
  if (!found || found.type !== "assistant" || !usage || !id || !Number.isFinite(at)) return;
  record.session ??= string(found.sessionId);
  if (record.session && !record.ids.includes(record.session)) record.ids.push(record.session);
  record.folder ??= string(found.cwd);

  const cached = count(usage.cache_read_input_tokens);
  const written = count(usage.cache_creation_input_tokens);
  const writtenForAnHour = Math.min(
    written,
    count(fields(usage.cache_creation)?.ephemeral_1h_input_tokens),
  );
  const input = count(usage.input_tokens) + cached + written;
  const output = count(usage.output_tokens);
  if (!input && !output) return;
  const earlier = record.entries.get(id);
  // A later line of the same answer can report more output, never less.
  if (earlier && earlier.input + earlier.output >= input + output) return;
  const model = modelName(message?.model);
  // Fast answers cost more than the list price, and by how much isn't recorded.
  const priced = isModelPriced(model, "anthropic") && (usage.speed ?? "standard") === "standard";
  const price = (tokens: number, out: number, read: number, write: number, ttl: "5m" | "1h") =>
    calculateCost(model, tokens, out, read, write, "inclusive", {
      providerType: "anthropic",
      cacheTtl: ttl,
    });
  record.entries.set(id, {
    id,
    at: earlier?.at ?? at,
    model,
    input,
    cached,
    output,
    cost: priced
      ? price(input, output, cached, written, "5m") +
        price(input, 0, 0, writtenForAnHour, "1h") -
        price(input, 0, 0, writtenForAnHour, "5m")
      : null,
  });
}

const CODEX_KIND = /"type":"(session_meta|turn_context|token_usage_record|event_msg)"/;
const HEAD_BYTES = 400;

/**
 * Codex reports a running total after each answer, and since late 2026 also a record per answer.
 * Files can hold either or both.
 */
export function readCodexLine(line: Buffer, record: SessionRecord, file: string): void {
  const head = line.toString("latin1", 0, HEAD_BYTES);
  const kind = CODEX_KIND.exec(head)?.[1];
  if (!kind || (kind === "event_msg" && !head.includes('"token_count"'))) return;
  const found = parse(line);
  const payload = fields(found?.payload);
  if (!found || !payload) return;
  if (kind === "session_meta") {
    // A forked session repeats the one it came from after its own.
    if (record.session) return;
    const id = string(payload.id);
    record.session = string(payload.session_id) ?? id;
    record.ids = [record.session, id].filter((value): value is string => Boolean(value));
    record.folder = string(payload.cwd);
    return;
  }
  if (kind === "turn_context") {
    record.model = string(payload.model) ?? record.model;
    return;
  }
  const at = Date.parse(String(found.timestamp));
  if (!Number.isFinite(at)) return;
  const add = (id: string, usage: Fields | undefined) => {
    const input = count(usage?.input_tokens);
    const output = count(usage?.output_tokens);
    if (!usage || (!input && !output)) return;
    const cached = Math.min(input, count(usage.cached_input_tokens));
    const written = Math.min(input - cached, count(usage.cache_write_input_tokens));
    const model = modelName(record.model);
    record.entries.set(id, {
      id,
      at,
      model,
      input,
      cached,
      output,
      cost: isModelPriced(model, "openai")
        ? calculateCost(model, input, output, cached, written, "inclusive", {
            providerType: "openai",
          })
        : null,
    });
  };
  if (kind === "token_usage_record") {
    const usage = fields(payload.usage);
    const id = string(payload.response_id);
    if (!usage || !id) return;
    add(id, usage);
    record.counted = count(usage.total_tokens);
    return;
  }
  const info = fields(payload.info);
  const last = fields(info?.last_token_usage);
  const total = count(fields(info?.total_token_usage)?.total_tokens);
  if (!last || !total) return;
  const answer = count(last.total_tokens);
  const repeated = total === record.total;
  // The first total of a forked session includes the session it came from.
  const inherited = record.total === undefined && total > answer;
  const counted = record.counted === answer;
  record.total = total;
  record.counted = undefined;
  if (!repeated && !inherited && !counted) add(`${file}:${total}`, last);
}
