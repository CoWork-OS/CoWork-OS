import {
  LLMMessage,
  LLMTool,
  LLMContent as _LLMContent,
  LLMToolResult as _LLMToolResult,
} from "./llm";
import { estimateImageTokens } from "./llm/image-utils";
import { getModelContextWindow, modelIdCandidates } from "../../shared/model-metadata";
import { isGpt6FixedEffortModel } from "../../shared/llm-provider-catalog";
import { PINNED_CONTEXT_OPEN_TAGS } from "./pinned-context-blocks";
import {
  OMITTED_ITEMS_NOTICE_RE,
  omittedCharsNotice,
  omittedCharsNoticeRegExp,
  omittedItemsNotice,
  spillPartHandle,
  stripSpillClauses,
  type SpillLocation,
  type ToolResultSpillSink,
} from "./tool-result-spill";

/**
 * Context Manager handles conversation history to prevent "input too long" errors
 * Manages context through compaction and truncation
 */

// Approximate token limits for different models
const MODEL_LIMITS: Record<string, number> = {
  // Claude Opus/Sonnet 4.6+ and the Claude 5 family ship a 1M window by default
  // (no beta header); Haiku 4.5 and the 4.5-and-older Opus/Sonnet models stay at 200K.
  "opus-4-6": 1_000_000,
  "sonnet-4-6": 1_000_000,
  "opus-4-5": 200000,
  "sonnet-4-5": 200000,
  "haiku-4-5": 200000,
  "sonnet-4": 200000,
  "sonnet-3-5": 200000,
  "haiku-3-5": 200000,
  // Common OpenAI model ids (conservative; underestimating is safer than overrunning).
  "gpt-4o": 128000,
  "gpt-4o-mini": 128000,
  "gpt-4-turbo": 128000,
  "gpt-4": 8_192,
  "gpt-6-astra": 1_050_000,
  "gpt-6.3-astra": 1_050_000,
  "gpt-6.1-sol": 1_050_000,
  "gpt-6.1-terra": 1_050_000,
  "gpt-6-sol": 1_050_000,
  "gpt-6-luna": 1_050_000,
  "gpt-3.5-turbo": 16000,
  o1: 200000,
  "o1-mini": 128000,
  "o1-pro": 200_000,
  "o3-mini": 200_000,
  "o4-mini": 200_000,
  default: 100000,
};

/**
 * Resolve a Claude context window from any id shape: catalog keys ("opus-4-6"),
 * API ids ("claude-sonnet-5", "claude-opus-4-5-20251101"), OpenRouter ids
 * ("anthropic/claude-sonnet-4.6"), Bedrock ids ("us.anthropic.claude-opus-4-6-v1:0"),
 * and legacy ids ("claude-3-5-sonnet-latest").
 */
function inferClaudeLimit(key: string): number | null {
  // Versions are 1-2 digits so date suffixes ("sonnet-4-20250514") are not read as one.
  const current = key.match(
    /(opus|sonnet|haiku|fable|mythos)[-_.]?(\d{1,2})(?!\d)(?:[-_.](\d{1,2})(?!\d))?/,
  );
  if (current) {
    const family = current[1];
    const major = Number(current[2]);
    const minor = current[3] ? Number(current[3]) : 0;
    if (family === "fable" || family === "mythos") return 1_000_000;
    if (family === "haiku" && major < 5) return 200000;
    if (major >= 5 || (major === 4 && minor >= 6)) return 1_000_000;
    return 200000;
  }

  if (
    key.includes("claude") ||
    key.includes("sonnet") ||
    key.includes("opus") ||
    key.includes("haiku")
  ) {
    return 200000;
  }

  return null;
}

/**
 * Fallback windows for models the catalogue does not list. Values are the smallest
 * window across the family's API models, so compaction never overruns.
 */
function inferOpenModelLimit(key: string): number | null {
  if (key.includes("gemini")) return 1_000_000;
  if (key.includes("kimi-k3")) return 1_048_576;
  if (/kimi-k2(?![-.]?0711)/.test(key)) return 262_144;
  if (key.includes("kimi") || key.includes("moonshot")) return 131_072;
  if (/glm-(?:4\.[6-9]|[5-9])/.test(key)) return 200_000;
  if (key.includes("glm")) return 131_072;
  if (key.includes("deepseek")) return 131_072;
  if (key.includes("minimax")) return 200_000;
  if (key.includes("qwen")) return 131_072;
  if (/grok-(?:[4-9])/.test(key)) return 256_000;
  if (key.includes("grok")) return 131_072;
  return null;
}

function inferModelLimit(modelKey: string): number | null {
  const key = modelKey.toLowerCase().trim();
  if (!key) return null;

  const catalogueLimit = getModelContextWindow(key);
  // Some Sonnet 4 / 4.5 routes advertise a beta window that CoWork does not enable.
  const claudeLimit = inferClaudeLimit(key);
  if (/sonnet[-_.]4(?!\d)/.test(key) && claudeLimit === 200_000) {
    return Math.min(catalogueLimit ?? 200_000, 200_000);
  }
  if (catalogueLimit && catalogueLimit > 0) return catalogueLimit;

  for (const candidate of modelIdCandidates(key)) {
    if (Object.hasOwn(MODEL_LIMITS, candidate)) return MODEL_LIMITS[candidate];
  }
  if (/gpt-6(?:\.[12])?-(?:astra|sol|terra|luna)/.test(key)) return 1_050_000;
  if (claudeLimit) return claudeLimit;

  // Try to parse "8k", "16k", "32k", "128k" patterns.
  const match = key.match(/(^|[^0-9])(\d{1,3})k([^0-9]|$)/);
  if (match) {
    const k = Number(match[2]);
    if (Number.isFinite(k) && k > 0) {
      return k * 1000;
    }
  }

  return inferOpenModelLimit(key);
}

// Room kept free for the model's reply. Large windows keep 8,000 tokens; windows
// under 32K keep a quarter of the window instead, because a fixed 8,000 took half
// of a 16K local window before the system prompt and tools were even counted.
const MAX_REPLY_RESERVE_TOKENS = 8000;
const MIN_REPLY_RESERVE_TOKENS = 1024;

/** Tokens kept free for the reply in a window of `windowTokens` (estimateTokens() units). */
export function getReplyReserveTokens(windowTokens: number): number {
  if (!Number.isFinite(windowTokens) || windowTokens <= 0) return MAX_REPLY_RESERVE_TOKENS;
  return Math.min(
    MAX_REPLY_RESERVE_TOKENS,
    Math.max(MIN_REPLY_RESERVE_TOKENS, Math.floor(windowTokens / 4)),
  );
}

// Maximum tokens for a single tool result
const MAX_TOOL_RESULT_TOKENS_DEFAULT = 10000;
const MAX_TOOL_RESULT_TOKENS_DOCUMENT = 30000;

// Number of trailing messages inspected to identify "active" file paths.
// Older messages that reference these paths are given budget priority during compaction.
const ACTIVE_PATH_CONTEXT_WINDOW = 4;

// Messages that begin with one of these tags are treated as "pinned" and should
// survive compaction. (They are system-generated context blocks, not normal chat turns.)
const PINNED_MESSAGE_TAG_PREFIXES = PINNED_CONTEXT_OPEN_TAGS;

function messageTextForPinnedCheck(message: LLMMessage): string {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";

  // Prefer the first text block if present.
  for (const block of message.content as Any[]) {
    if (block && block.type === "text" && typeof block.text === "string") {
      return block.text;
    }
  }
  return "";
}

function isPinnedMessage(message: LLMMessage): boolean {
  const text = messageTextForPinnedCheck(message).trimStart();
  if (!text) return false;
  return PINNED_MESSAGE_TAG_PREFIXES.some((prefix) => text.startsWith(prefix));
}

interface RetentionGroup {
  start: number;
  messages: LLMMessage[];
  tokens: number;
  completedToolExchange: boolean;
}

/** Keep an assistant call batch atomic, including results split over consecutive user messages. */
function buildRetentionGroups(history: LLMMessage[]): RetentionGroup[] {
  const groups: RetentionGroup[] = [];
  for (let start = 0; start < history.length;) {
    const first = history[start];
    const pending = new Set(
      first.role === "assistant" && Array.isArray(first.content)
        ? first.content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []))
        : [],
    );
    let end = start + 1;
    while (pending.size && end < history.length) {
      const next = history[end];
      if (next.role !== "user" || !Array.isArray(next.content)) break;
      const resultIds = next.content.flatMap((block) =>
        block.type === "tool_result" ? [block.tool_use_id] : [],
      );
      if (!resultIds.length || !resultIds.every((id) => pending.has(id))) break;
      for (const id of resultIds) pending.delete(id);
      end++;
    }
    const messages = history.slice(start, end);
    groups.push({
      start,
      messages,
      tokens: messages.reduce((sum, msg) => sum + estimateMessageTokens(msg), 0),
      completedToolExchange: end > start + 1 && pending.size === 0,
    });
    start = end;
  }
  return groups;
}

/**
 * Estimate token count from text (rough approximation)
 * LLMs use ~4 characters per token on average for English text
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Estimate tokens for a message
 */
export function estimateMessageTokens(message: LLMMessage): number {
  if (typeof message.content === "string") {
    return estimateTokens(message.content) + 10; // Add overhead for role, etc.
  }

  let tokens = 10; // Base overhead
  for (const content of message.content) {
    if (content.type === "text") {
      tokens += estimateTokens(content.text);
    } else if (content.type === "tool_use") {
      tokens += estimateTokens(content.name) + estimateTokens(JSON.stringify(content.input));
    } else if (content.type === "tool_result") {
      tokens += estimateTokens(content.content);
    } else if (content.type === "image") {
      tokens += estimateImageTokens(content);
    }
  }
  return tokens + estimateAnthropicThinkingTokens(message);
}

/**
 * Anthropic thinking blocks ride on `reasoning` and are sent back with the turn
 * (see llm/anthropic-thinking.ts). The signature carries the encrypted thinking,
 * so its length stands in for the thinking even when the text is omitted.
 * Kimi reasoning_content rides on `reasoning` too and is resent with every request.
 */
function estimateAnthropicThinkingTokens(message: LLMMessage): number {
  if (message.role !== "assistant" || !Array.isArray(message.reasoning)) return 0;
  let tokens = 0;
  for (const item of message.reasoning) {
    if (item?.format === "chat-reasoning-content") {
      // Kimi K3 reasoning_content is resent as plain text with the message.
      tokens += estimateTokens(String((item.data as Any)?.reasoning_content || ""));
      continue;
    }
    if (item?.format !== "anthropic") continue;
    const block = (item.data as { block?: Any } | undefined)?.block;
    if (block?.type === "thinking") {
      tokens +=
        estimateTokens(String(block.thinking || "")) +
        estimateTokens(String(block.signature || ""));
    } else if (block?.type === "redacted_thinking") {
      tokens += estimateTokens(String(block.data || ""));
    }
  }
  return tokens;
}

/**
 * Estimate the tokens tool definitions (name, description, input schema) add to
 * every request that offers them.
 */
export function estimateToolSchemaTokens(
  tools: Array<Pick<LLMTool, "name" | "description" | "input_schema">>,
): number {
  let total = 0;
  for (const tool of tools || []) {
    total +=
      estimateTokens(String(tool?.name || "")) +
      estimateTokens(String(tool?.description || "")) +
      estimateTokens(JSON.stringify(tool?.input_schema || {}));
  }
  return total;
}

/**
 * Estimate total tokens for all messages
 */
export function estimateTotalTokens(messages: LLMMessage[], systemPrompt?: string): number {
  let total = systemPrompt ? estimateTokens(systemPrompt) : 0;
  for (const msg of messages) {
    total += estimateMessageTokens(msg);
  }
  return total;
}

/**
 * Truncate a string to fit within token limit
 */
export function truncateToTokens(text: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  if (text.length <= maxChars) return text;

  const truncated = text.slice(0, maxChars - 100);
  return truncated + "\n\n[... content truncated due to length ...]";
}

/**
 * Safely parse JSON, returning null if parsing fails
 */
function safeJsonParse(jsonString: string): Any | null {
  try {
    return JSON.parse(jsonString);
  } catch {
    return null;
  }
}

function isExpandedDocumentPayload(parsed: Any): boolean {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  if (typeof parsed.content !== "string") return false;

  const format = String(parsed.format || "").toLowerCase();
  if (format === "docx" || format === "pdf" || format === "pptx") return true;

  const filePath = String(parsed.path || "").toLowerCase();
  return /\.(docx|pdf|pptx)$/i.test(filePath);
}

function getToolResultTokenBudget(parsed: Any | null): number {
  if (parsed && isExpandedDocumentPayload(parsed)) {
    return MAX_TOOL_RESULT_TOKENS_DOCUMENT;
  }
  return MAX_TOOL_RESULT_TOKENS_DEFAULT;
}

// Strings at or below this many JSON-escaped chars are never shortened.
const MIN_TRIMMED_STRING_CHARS = 400;
// Room kept free for the `_truncated` note added to trimmed JSON objects.
const TRUNCATION_NOTE_RESERVE = 400;
// Log-like fields report failures at the end, so they keep more tail than head.
const LOG_LIKE_KEYS = new Set([
  "stdout",
  "stderr",
  "output",
  "log",
  "logs",
  "trace",
  "traceback",
  "stack",
  "stacktrace",
]);
const LOG_HEAD_RATIO = 0.3;
const DEFAULT_HEAD_RATIO = 0.6;
const PLAIN_TEXT_HEAD_RATIO = 0.5;
// Trailing window notes written by read_file ("[... File window 0-30000 of 90000 bytes ...]",
// "[... Content window ...]") and parse_document ("[Content window 0-50000 of 90000 characters]").
const READ_WINDOW_NOTE_RE =
  /\n{1,2}\[(?:\.\.\. )?(?:File|Content) window (\d+)-(\d+) of (?:at least )?(\d+) (bytes|chars|characters)(?: \.\.\.)?\]\s*$/;
const READ_FILES_TRUNCATION_NOTE_RE = /\[\.\.\. truncated by read_files \.\.\.\]\s*$/;
// Notes this module appends when it trims a read window or a read_files entry. Compaction
// can trim a result again, and these must not be mistaken for file content then.
const TRIMMED_READ_NOTE_RE =
  /\n\n\[\.\.\. trimmed to fit the tool-result budget: delivered (?:bytes|chars) \d+-\d+ of \d+\. Call [a-z_]+ with [A-Za-z_]+=\d+ to continue \.\.\.\]\s*$/;
const TRIMMED_READ_FILES_NOTE_RE =
  /\n\n\[\.\.\. \d+ chars of this file omitted to fit the tool-result budget\. Call read_file with path .*? to read the rest \.\.\.\]\s*$/;

function isPlainObject(value: unknown): value is Record<string, Any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Move a cut point so it never separates a surrogate pair. */
function alignCut(text: string, index: number, direction: "back" | "forward"): number {
  if (index <= 0 || index >= text.length) return index;
  if (isHighSurrogate(text.charCodeAt(index - 1)) && isLowSurrogate(text.charCodeAt(index))) {
    return direction === "back" ? index - 1 : index + 1;
  }
  return index;
}

/** End a head excerpt right after a nearby newline so it holds whole lines. */
function snapHeadEnd(text: string, end: number): number {
  if (end <= 0) return 0;
  const newline = text.lastIndexOf("\n", end - 1);
  if (newline >= 0 && end - (newline + 1) <= Math.min(2000, Math.floor(end / 4))) {
    return newline + 1;
  }
  return alignCut(text, end, "back");
}

/** Start a tail excerpt at the beginning of a nearby line. */
function snapTailStart(text: string, start: number): number {
  if (start <= 0) return 0;
  if (text[start - 1] === "\n") return start;
  const newline = text.indexOf("\n", start);
  if (
    newline >= 0 &&
    newline + 1 - start <= Math.min(2000, Math.floor((text.length - start) / 4))
  ) {
    return newline + 1;
  }
  return alignCut(text, start, "forward");
}

/**
 * Keep the start and the end of text within maxChars and mark the omitted middle,
 * so errors and summaries at the end of an output survive truncation.
 *
 * With `spillHandle`, the caller keeps `text` itself under that handle and the notice
 * says where in it the omitted middle starts. Without one, the notice of an earlier trim
 * inside the new cut keeps pointing at its spilled text, at the new cut's offset.
 */
function trimHeadTail(
  text: string,
  maxChars: number,
  headRatio: number,
  spillHandle?: string,
): string {
  if (text.length <= maxChars) return text;
  const notices = Array.from(text.matchAll(omittedCharsNoticeRegExp()), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    omitted: Number(match[1]),
    handle: match[2],
    offset: match[3] === undefined ? undefined : Number(match[3]),
  }));
  const widestSpill: SpillLocation | undefined = spillHandle
    ? { handle: spillHandle, offset: text.length }
    : notices.some((notice) => notice.handle)
      ? { handle: "sp000000000000.000000", offset: text.length }
      : undefined;
  const keep = Math.max(0, maxChars - omittedCharsNotice(text.length, widestSpill).length - 2);
  const headBudget = Math.floor(keep * headRatio);
  let headEnd = snapHeadEnd(text, headBudget);
  let tailStart = Math.max(headEnd, snapTailStart(text, text.length - (keep - headBudget)));
  // Never cut through an earlier notice.
  for (const notice of notices) {
    if (headEnd > notice.start && headEnd < notice.end) headEnd = notice.start;
    if (tailStart > notice.start && tailStart < notice.end) tailStart = notice.end;
  }
  tailStart = Math.max(headEnd, tailStart);
  const head = text.slice(0, headEnd);
  const tail = text.slice(tailStart);
  // Text trimmed before (e.g. re-trimmed during compaction) carries earlier notices:
  // count what they stood for instead of the notice text itself.
  let omitted = tailStart - headEnd;
  let reused: SpillLocation | undefined;
  const headHasNotice = notices.some((notice) => notice.end <= headEnd);
  for (const notice of notices) {
    if (notice.start < headEnd || notice.end > tailStart) continue;
    omitted += notice.omitted - (notice.end - notice.start);
    if (!reused && notice.handle && notice.offset !== undefined) {
      // Text before the first notice is a prefix of what that notice's handle keeps, so
      // the new cut starts that many characters earlier in the same kept text.
      reused = {
        handle: notice.handle,
        offset: headHasNotice
          ? notice.offset
          : Math.max(0, notice.offset - (notice.start - headEnd)),
      };
    }
  }
  const spill = spillHandle ? { handle: spillHandle, offset: headEnd } : reused;
  // Always exactly one newline on each side, so a notice can be told apart from the text.
  const beforeNotice = head ? "\n" : "";
  const afterNotice = tail ? "\n" : "";
  return `${head}${beforeNotice}${omittedCharsNotice(omitted, spill)}${afterNotice}${tail}`;
}

function jsonEscapedLength(text: string): number {
  return JSON.stringify(text).length - 2;
}

/** Length of the longest prefix of text[0, end) whose JSON-escaped form fits budget. */
function prefixWithinEscapedBudget(text: string, end: number, budget: number): number {
  let used = 0;
  let index = 0;
  while (index < end) {
    const code = text.charCodeAt(index);
    let width = 1;
    let cost = 1;
    if (code === 0x22 || code === 0x5c) {
      cost = 2;
    } else if (code < 0x20) {
      cost =
        code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d ? 2 : 6;
    } else if (
      isHighSurrogate(code) &&
      index + 1 < end &&
      isLowSurrogate(text.charCodeAt(index + 1))
    ) {
      width = 2;
      cost = 2;
    } else if (isHighSurrogate(code) || isLowSurrogate(code)) {
      cost = 6;
    }
    if (used + cost > budget) break;
    used += cost;
    index += width;
  }
  return index;
}

/**
 * Size of text in the unit its read window is measured in: read_file windows plain-text
 * files in UTF-8 bytes and extracted document text (and parse_document) in characters.
 */
function readWindowUnits(text: string, unit: "bytes" | "chars"): number {
  return unit === "bytes" ? Buffer.byteLength(text, "utf8") : text.length;
}

/**
 * read_file / parse_document payload: keep a head of the window and report exactly where
 * the delivered text ends, so continuing from the reported offset never skips content.
 */
function fitWindowedReadPayload(parsed: Record<string, Any>, maxChars: number): string | null {
  const content = parsed.content as string;
  const window = parsed.window as { start: number; end: number; total: number };
  const isParseDocument = typeof parsed.detected_type === "string";
  const toolName = isParseDocument ? "parse_document" : "read_file";
  const startParam = isParseDocument ? "start_char" : "startChar";
  const unit = isParseDocument || typeof parsed.format === "string" ? "chars" : "bytes";
  const windowNote = READ_WINDOW_NOTE_RE.exec(content) || TRIMMED_READ_NOTE_RE.exec(content);
  const bodyEnd = windowNote ? windowNote.index : content.length;

  const describe = (deliveredEnd: number) => ({
    note:
      `\n\n[... trimmed to fit the tool-result budget: delivered ${unit} ${window.start}-${deliveredEnd}` +
      ` of ${window.total}. Call ${toolName} with ${startParam}=${deliveredEnd} to continue ...]`,
    hint:
      "This result was trimmed to fit the tool-result budget. " +
      `Call ${toolName} with ${startParam}=${deliveredEnd} to continue reading.`,
  });
  const build = (keptContent: string, deliveredEnd: number): Record<string, Any> => {
    const text = describe(deliveredEnd);
    const next: Record<string, Any> = {
      ...parsed,
      content: keptContent + text.note,
      truncated: true,
      window: { ...window, end: deliveredEnd },
      hint: text.hint,
    };
    if (isParseDocument) {
      next.next_start_char = deliveredEnd;
      next.char_count = next.content.length;
    } else {
      next.nextStartChar = deliveredEnd;
    }
    return next;
  };

  // Measure the fixed part with the widest possible offsets.
  const available = maxChars - JSON.stringify(build("", window.total)).length;
  if (available < MIN_TRIMMED_STRING_CHARS) return null;
  const fitted = prefixWithinEscapedBudget(content, bodyEnd, available);
  // The window body already fits: the overflow is elsewhere, so trim generically.
  if (fitted >= bodyEnd) return null;
  const cut = snapHeadEnd(content, fitted);
  const removedUnits = readWindowUnits(content.slice(cut, bodyEnd), unit);
  const deliveredEnd = Math.max(window.start, window.end - removedUnits);
  const serialized = JSON.stringify(build(content.slice(0, cut), deliveredEnd));
  return serialized.length <= maxChars ? serialized : null;
}

interface TrimSlot {
  label: string;
  original: string;
  escapedLength: number;
  render: (maxRawChars: number) => string;
  assign: (value: string) => void;
  /** Handle the slot's full text is kept under when it is trimmed (Inline & Spill). */
  spillHandle?: string;
}

/**
 * Shorten the longest strings to one shared cap (short strings stay intact) so the
 * serialized root fits maxChars. Returns false when even the minimum cap is too large.
 */
function fitTrimSlots(root: unknown, slots: TrimSlot[], maxChars: number): boolean {
  const candidates = slots.filter((slot) => slot.escapedLength > MIN_TRIMMED_STRING_CHARS);
  if (candidates.length === 0) return false;
  for (const slot of candidates) slot.assign("");
  const fixedChars = JSON.stringify(root).length;
  const valueFor = (slot: TrimSlot, cap: number): string =>
    slot.escapedLength <= cap
      ? slot.original
      : slot.render(Math.floor((cap * slot.original.length) / slot.escapedLength));
  const totalFor = (cap: number): number =>
    candidates.reduce((sum, slot) => sum + jsonEscapedLength(valueFor(slot, cap)), fixedChars);

  let low = MIN_TRIMMED_STRING_CHARS;
  let high = candidates.reduce((max, slot) => Math.max(max, slot.escapedLength), low);
  const fits = totalFor(low) <= maxChars;
  if (fits) {
    while (high - low > 32) {
      const mid = Math.floor((low + high) / 2);
      if (totalFor(mid) <= maxChars) low = mid;
      else high = mid;
    }
  }
  for (const slot of candidates) slot.assign(valueFor(slot, low));
  return fits;
}

function collectTrimSlots(
  parent: Record<string, Any> | Any[],
  key: string | number,
  label: string,
  headRatio: number,
  out: TrimSlot[],
  depth = 0,
): void {
  const value = (parent as Any)[key];
  if (typeof value === "string") {
    const slot: TrimSlot = {
      label: label || "(result)",
      original: value,
      escapedLength: jsonEscapedLength(value),
      render: (maxRawChars) => trimHeadTail(value, maxRawChars, headRatio, slot.spillHandle),
      assign: (next) => {
        (parent as Any)[key] = next;
      },
    };
    out.push(slot);
    return;
  }
  if (depth > 32 || !value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((_item, index) =>
      collectTrimSlots(value, index, `${label}[${index}]`, headRatio, out, depth + 1),
    );
    return;
  }
  for (const childKey of Object.keys(value)) {
    const childRatio = LOG_LIKE_KEYS.has(childKey.toLowerCase()) ? LOG_HEAD_RATIO : headRatio;
    const childLabel = label ? `${label}.${childKey}` : childKey;
    collectTrimSlots(value, childKey, childLabel, childRatio, out, depth + 1);
  }
}

function collectArrays(value: unknown, label: string, out: Array<{ label: string; items: Any[] }>) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    if (value.length > 1) out.push({ label: label || "(result)", items: value });
    value.forEach((item, index) => collectArrays(item, `${label}[${index}]`, out));
    return;
  }
  for (const [childKey, child] of Object.entries(value)) {
    collectArrays(child, label ? `${label}.${childKey}` : childKey, out);
  }
}

const SPILL_HANDLE_IN_TEXT_RE = /handle="(sp[0-9a-f]{12}(?:\.\d{1,6})?)"/;

interface DroppedArrayItems {
  label: string;
  /** The array; its last item is the notice that stands for the dropped items. */
  items: Any[];
  /** Handle the dropped items are to be kept under, with their text (one JSON line each). */
  kept?: { handle: string; text: string };
}

/**
 * Drop trailing items of the largest array, leaving a notice. With `spillHandle`, the
 * notice says how to read the dropped items, which the caller keeps under that handle.
 */
function dropTrailingArrayItems(
  root: unknown,
  maxChars: number,
  spillHandle?: string,
): DroppedArrayItems | null {
  const arrays: Array<{ label: string; items: Any[] }> = [];
  collectArrays(root, "", arrays);
  let target: { label: string; items: Any[]; size: number } | null = null;
  for (const entry of arrays) {
    const size = JSON.stringify(entry.items).length;
    if (!target || size > target.size) target = { ...entry, size };
  }
  if (!target) return null;

  const items = target.items;
  let omitted = 0;
  const lastItem = items[items.length - 1];
  const previousNotice =
    typeof lastItem === "string" ? OMITTED_ITEMS_NOTICE_RE.exec(lastItem) : null;
  // A notice from an earlier trim keeps its handle when no new one is given.
  let handle = spillHandle;
  if (previousNotice) {
    items.pop();
    omitted += Number(previousNotice[1]);
    handle ??= SPILL_HANDLE_IN_TEXT_RE.exec(lastItem as string)?.[1];
  }
  const excess = JSON.stringify(root).length - maxChars + 96 + (handle ? 80 : 0);
  let removedChars = 0;
  const dropped: Any[] = [];
  while (items.length > 1 && removedChars < excess) {
    const item = items.pop();
    dropped.unshift(item);
    removedChars += JSON.stringify(item).length + 1;
    omitted += 1;
  }
  items.push(omittedItemsNotice(omitted, handle));
  if (!spillHandle) return { label: target.label, items };
  // An earlier notice goes last, so its own handle can still be followed.
  const keptLines = dropped.map((item) => JSON.stringify(item));
  if (previousNotice) keptLines.push(lastItem as string);
  return { label: target.label, items, kept: { handle: spillHandle, text: keptLines.join("\n") } };
}

function newSpillBase(sink: ToolResultSpillSink | undefined): string | undefined {
  if (!sink) return undefined;
  try {
    return sink.newHandle();
  } catch {
    return undefined;
  }
}

function writeSpill(
  sink: ToolResultSpillSink | undefined,
  parts: ReadonlyMap<string, string>,
): boolean {
  if (!sink || parts.size === 0) return false;
  try {
    return sink.write(parts);
  } catch {
    return false;
  }
}

/**
 * Fit any other JSON value: shorten long strings head+tail (logs keep more tail), then
 * drop trailing items of long arrays. Small fields such as exit codes stay intact and the
 * output remains valid JSON. With a spill sink, what is cut is kept under handles and
 * each notice says how to read it with tool_result_read.
 */
function fitGenericJson(
  root: unknown,
  maxChars: number,
  spill?: ToolResultSpillSink,
): string | null {
  // Strings are reassigned through their container, so wrap the root once.
  const holder: Record<string, Any> = { value: root };
  const wrapperChars = JSON.stringify({ value: null }).length - "null".length;
  const objectRoot = isPlainObject(root);
  const valueBudget = maxChars - (objectRoot ? TRUNCATION_NOTE_RESERVE : 0);
  const spillBase = newSpillBase(spill);

  const slots: TrimSlot[] = [];
  collectTrimSlots(holder, "value", "", DEFAULT_HEAD_RATIO, slots);
  const trimmedLabels = new Set<string>();
  const currentValues = new Map<TrimSlot, string>();
  // Only strings long enough to be trimmed get a part handle; parts are numbered in order.
  let nextPart = 0;
  for (const slot of slots) {
    if (spillBase && slot.escapedLength > MIN_TRIMMED_STRING_CHARS) {
      slot.spillHandle = spillPartHandle(spillBase, nextPart++);
    }
    const assign = slot.assign;
    slot.assign = (next) => {
      assign(next);
      currentValues.set(slot, next);
      if (next !== slot.original) trimmedLabels.add(slot.label);
      else trimmedLabels.delete(slot.label);
    };
  }

  const fitsBudget = () => JSON.stringify(holder.value).length <= valueBudget;
  let fits = fitTrimSlots(holder, slots, valueBudget + wrapperChars) || fitsBudget();
  const droppedFrom = new Set<string>();
  const dropNotices: DroppedArrayItems[] = [];
  for (let attempt = 0; !fits && attempt < 8; attempt += 1) {
    const dropped = dropTrailingArrayItems(
      holder.value,
      valueBudget,
      spillBase ? spillPartHandle(spillBase, nextPart++) : undefined,
    );
    if (!dropped) break;
    droppedFrom.add(dropped.label);
    dropNotices.push(dropped);
    fits = fitsBudget();
  }
  if (!fits) return null;

  // Keep what was cut, all at once: every trimmed string whose notice names its handle,
  // and the dropped array items. If nothing could be kept, the notices lose their hints.
  let spilled = false;
  if (spillBase) {
    const parts = new Map<string, string>();
    for (const slot of slots) {
      const value = currentValues.get(slot);
      if (
        slot.spillHandle &&
        value !== undefined &&
        value !== slot.original &&
        value.includes(`handle="${slot.spillHandle}"`)
      ) {
        parts.set(slot.spillHandle, slot.original);
      }
    }
    for (const dropped of dropNotices) {
      if (dropped.kept) parts.set(dropped.kept.handle, dropped.kept.text);
    }
    spilled = parts.size > 0 && writeSpill(spill, parts);
    if (parts.size > 0 && !spilled) {
      for (const slot of slots) {
        const value = currentValues.get(slot);
        if (slot.spillHandle && value !== undefined && parts.has(slot.spillHandle)) {
          slot.assign(stripSpillClauses(value, slot.spillHandle));
        }
      }
      for (const dropped of dropNotices) {
        const notice = dropped.items[dropped.items.length - 1];
        if (dropped.kept && typeof notice === "string") {
          dropped.items[dropped.items.length - 1] = stripSpillClauses(notice, dropped.kept.handle);
        }
      }
    }
  }

  if (objectRoot) {
    const fields = Array.from(trimmedLabels).slice(0, 6);
    const parts = [
      "This result was trimmed to fit the tool-result budget.",
      fields.length > 0
        ? spilled
          ? `Shortened fields: ${fields.join(", ")}. Each "[... N chars omitted ...]" marker says how to read the omitted text with tool_result_read.`
          : `Shortened fields (omitted text marked "[... N chars omitted ...]"): ${fields.join(", ")}.`
        : "",
      droppedFrom.size > 0
        ? `Trailing items dropped from: ${Array.from(droppedFrom).join(", ")}.`
        : "",
    ];
    (root as Record<string, Any>)._truncated = parts.filter(Boolean).join(" ").slice(0, 380);
  }
  const serialized = JSON.stringify(holder.value);
  return serialized.length <= maxChars ? serialized : null;
}

/** Where a read_files entry's text ends in its file, if that can be determined. */
function describeReadFilesEntryWindow(
  file: Record<string, Any>,
): { end: number; unit: "bytes" | "chars" } | null {
  const content = file.content as string;
  const windowNote = READ_WINDOW_NOTE_RE.exec(content);
  if (windowNote) {
    return { end: Number(windowNote[2]), unit: windowNote[4] === "bytes" ? "bytes" : "chars" };
  }
  const trimmedNote = TRIMMED_READ_FILES_NOTE_RE.exec(content);
  if (trimmedNote) {
    // Trimmed before: the text shown so far ends where the earlier note said to continue.
    const continueAt = / and startChar=(\d+) to read the rest \.\.\.\]\s*$/.exec(trimmedNote[0]);
    if (!continueAt) return null;
    return {
      end: Number(continueAt[1]),
      unit: typeof file.format === "string" ? "chars" : "bytes",
    };
  }
  if (READ_FILES_TRUNCATION_NOTE_RE.test(content)) return null;
  // A plain-text file read whole: its window ends at the file size in bytes.
  if (typeof file.format !== "string" && Number.isFinite(file.size)) {
    return { end: Number(file.size), unit: "bytes" };
  }
  return null;
}

/**
 * read_files payload: shorten file contents (head only, small files stay intact), say
 * where each trimmed file continues, and keep skippedFiles/warnings and valid JSON.
 */
function fitReadFilesPayload(parsed: Record<string, Any>, maxChars: number): string | null {
  const files = parsed.files as Array<Record<string, Any>>;
  const budget = maxChars - TRUNCATION_NOTE_RESERVE;
  const originals = files.map((file) => ({ ...file }));
  const originalFileCount = files.length;
  const originalSkipped = typeof parsed.skipped === "number" ? parsed.skipped : 0;

  const buildSlots = (): TrimSlot[] =>
    files.map((file, index) => {
      const original = originals[index]!;
      const content = original.content as string;
      const windowInfo = describeReadFilesEntryWindow(original);
      const windowNote =
        READ_WINDOW_NOTE_RE.exec(content) || TRIMMED_READ_FILES_NOTE_RE.exec(content);
      const bodyEnd = windowNote
        ? windowNote.index
        : content.replace(READ_FILES_TRUNCATION_NOTE_RE, "").length;
      let lastRender: { value: string; nextStartChar?: number } | null = null;
      return {
        label: String(original.path || `files[${index}]`),
        original: content,
        escapedLength: jsonEscapedLength(content),
        render: (maxRawChars) => {
          const notice = (omitted: number, nextStartChar?: number) =>
            `\n\n[... ${omitted} chars of this file omitted to fit the tool-result budget. ` +
            `Call read_file with path ${JSON.stringify(String(original.path || ""))}` +
            (nextStartChar !== undefined ? ` and startChar=${nextStartChar}` : "") +
            " to read the rest ...]";
          const reserve = notice(content.length, Number.MAX_SAFE_INTEGER).length;
          const cut = Math.min(bodyEnd, snapHeadEnd(content, Math.max(0, maxRawChars - reserve)));
          const nextStartChar = windowInfo
            ? Math.max(
                0,
                windowInfo.end - readWindowUnits(content.slice(cut, bodyEnd), windowInfo.unit),
              )
            : undefined;
          const value = content.slice(0, cut) + notice(content.length - cut, nextStartChar);
          lastRender = { value, nextStartChar };
          return value;
        },
        assign: (value) => {
          if (value === content || value === "") {
            Object.assign(file, original, { content: value });
            return;
          }
          file.content = value;
          file.truncated = true;
          delete file.nextStartChar;
          delete file.window;
          if (lastRender?.value === value && lastRender.nextStartChar !== undefined) {
            file.nextStartChar = lastRender.nextStartChar;
            if (isPlainObject(original.window)) {
              file.window = { ...original.window, end: lastRender.nextStartChar };
            }
          }
        },
      };
    });

  const skippedFiles = Array.isArray(parsed.skippedFiles) ? parsed.skippedFiles : null;
  let fits = fitTrimSlots(parsed, buildSlots(), budget);
  while (!fits && files.length > 1 && skippedFiles) {
    // Too many files to show even a short head of each: skip the last ones explicitly.
    const dropped = files.pop()!;
    originals.pop();
    skippedFiles.push({
      path: dropped.path,
      reason: "Omitted to fit the tool-result budget; read it with read_file.",
    });
    fits = fitTrimSlots(parsed, buildSlots(), budget);
  }
  if (!fits) return null;

  parsed.truncated = true;
  if (typeof parsed.included === "number") parsed.included = files.length;
  if (typeof parsed.skipped === "number") {
    // A single skippedFiles summary can stand for many files omitted by
    // maxFiles. Count actual newly dropped files without losing that total.
    parsed.skipped = originalSkipped + originalFileCount - files.length;
  }
  const notice =
    "Some file contents were trimmed to fit the tool-result budget; each trimmed file says " +
    "where to continue with read_file.";
  if (Array.isArray(parsed.warnings)) parsed.warnings.push(notice);
  else parsed._truncated = notice;
  const serialized = JSON.stringify(parsed);
  return serialized.length <= maxChars ? serialized : null;
}

function isWindowedReadPayload(parsed: unknown): parsed is Record<string, Any> {
  if (!isPlainObject(parsed) || typeof parsed.content !== "string") return false;
  const window = parsed.window;
  return (
    isPlainObject(window) &&
    Number.isFinite(window.start) &&
    Number.isFinite(window.end) &&
    Number.isFinite(window.total)
  );
}

function isReadFilesPayload(parsed: unknown): parsed is Record<string, Any> {
  return (
    isPlainObject(parsed) &&
    Array.isArray(parsed.files) &&
    parsed.files.length > 0 &&
    parsed.files.every((file: unknown) => isPlainObject(file) && typeof file.content === "string")
  );
}

/**
 * Bound a tool result to the per-result budget without misleading the model:
 * - read_file / parse_document windows keep a head and report the real delivered end
 *   (`window.end`, `nextStartChar` / `next_start_char`, `truncated: true`);
 * - read_files trims per file and keeps skippedFiles/warnings;
 * - other JSON keeps small fields intact and shortens long strings head+tail;
 * - plain text keeps head and tail around an explicit omission marker.
 *
 * With `options.spill` (Inline & Spill), the text a marker stands for is kept under a
 * handle and the marker says how to page through it with tool_result_read. read_file,
 * parse_document and read_files windows already say where to continue, so they are not spilled.
 */
export function truncateToolResult(
  result: string,
  options: { spill?: ToolResultSpillSink } = {},
): string {
  if (typeof result !== "string") {
    return "";
  }
  // Every budget is at least the default, so short results need no parsing.
  if (result.length <= MAX_TOOL_RESULT_TOKENS_DEFAULT * 4) return result;

  const parsed = safeJsonParse(result);
  const maxChars = getToolResultTokenBudget(parsed) * 4;
  if (result.length <= maxChars) return result;

  if (parsed !== null && typeof parsed === "object") {
    if (isWindowedReadPayload(parsed)) {
      const fitted = fitWindowedReadPayload(parsed, maxChars);
      if (fitted !== null) return fitted;
    }
    if (isReadFilesPayload(parsed)) {
      const fitted = fitReadFilesPayload(safeJsonParse(result), maxChars);
      if (fitted !== null) return fitted;
    }
    const fitted = fitGenericJson(safeJsonParse(result), maxChars, options.spill);
    if (fitted !== null) return fitted;
  } else if (typeof parsed === "string") {
    const fitted = fitGenericJson(parsed, maxChars, options.spill);
    if (fitted !== null) return fitted;
  }

  // The whole text is kept, so the notice's offset is simply where the cut starts.
  const handle = newSpillBase(options.spill);
  const kept = handle !== undefined && writeSpill(options.spill, new Map([[handle, result]]));
  return trimHeadTail(result, maxChars, PLAIN_TEXT_HEAD_RATIO, kept ? handle : undefined);
}

export type CompactionKind = "none" | "tool_truncation_only" | "message_removal";

export type CompactionMeta = {
  availableTokens: number;
  originalTokens: number;
  truncatedToolResults: {
    didTruncate: boolean;
    count: number;
    tokensAfter: number;
  };
  removedMessages: {
    didRemove: boolean;
    count: number;
    tokensAfter: number;
    messages: LLMMessage[];
  };
  kind: CompactionKind;
};

export type CompactionResult = {
  messages: LLMMessage[];
  meta: CompactionMeta;
};

/**
 * How many real tokens the model produces per token that estimateTokens() counts.
 * Claude Opus 4.7 introduced a tokenizer (also used by Opus 4.8, Opus 5.x and Fable)
 * that produces up to ~1.35x as many tokens as earlier Claude models for the same
 * text. CoWork's chars/4 estimate is calibrated on the older tokenizers, so without
 * this factor compaction would kick in too late and requests could overrun the window.
 * Billing is unaffected: costs use the token counts the provider reports.
 */
export function getTokenizerInflation(modelKey: string): number {
  const key = String(modelKey || "").toLowerCase();
  if (/(fable|mythos)/.test(key)) return 1.35;
  const opus = key.match(/opus[-_.]?(\d{1,2})(?!\d)(?:[-_.](\d{1,2})(?!\d))?/);
  if (opus) {
    const major = Number(opus[1]);
    const minor = opus[2] ? Number(opus[2]) : 0;
    if (major >= 5 || (major === 4 && minor >= 7)) return 1.35;
  }
  return 1;
}

/**
 * Context Manager class
 */
export class ContextManager {
  private modelKey: string;
  private maxTokens: number;
  private maxInputTokens: number;
  private tokenizerInflation: number;
  private contextWindowLimit?: () => number | undefined;

  /**
   * @param opts.contextWindowLimit Runtime window the serving backend actually
   *   uses (for example Ollama's num_ctx); the budget never exceeds it.
   */
  constructor(
    modelKey: string = "default",
    opts?: { contextWindowLimit?: () => number | undefined },
  ) {
    this.modelKey = modelKey;
    this.maxTokens = inferModelLimit(modelKey) || MODEL_LIMITS.default;
    // These GPT-6 models have distinct context and input limits.
    this.maxInputTokens = isGpt6FixedEffortModel(modelKey) ? 922_000 : Infinity;
    this.tokenizerInflation = getTokenizerInflation(modelKey);
    this.contextWindowLimit = opts?.contextWindowLimit;
  }

  private getContextWindowTokens(): number {
    const runtimeLimit = this.contextWindowLimit?.();
    return typeof runtimeLimit === "number" && Number.isFinite(runtimeLimit) && runtimeLimit > 0
      ? Math.min(this.maxTokens, Math.floor(runtimeLimit))
      : this.maxTokens;
  }

  /** Tokens kept free for the reply, in estimateTokens() units. */
  getReservedReplyTokens(): number {
    return getReplyReserveTokens(
      Math.floor(this.getContextWindowTokens() / this.tokenizerInflation),
    );
  }

  /**
   * Get available tokens for messages (after reserving for system and response),
   * expressed in estimateTokens() units so callers can compare estimates directly.
   */
  getAvailableTokens(systemPromptTokens: number = 0): number {
    return (
      Math.min(
        Math.floor(this.getContextWindowTokens() / this.tokenizerInflation) -
          this.getReservedReplyTokens(),
        Math.floor(this.maxInputTokens / this.tokenizerInflation),
      ) - systemPromptTokens
    );
  }

  /**
   * How tool definitions share the window, in estimateTokens() units.
   * `counted` is what the conversation budget charges for them: at most half of the
   * room the system prompt and reply reserve leave, so a large catalog still leaves
   * room for the conversation. `offered` is the most one request may carry: beyond
   * `counted` the definitions eat into the reply reserve, so they may take at most
   * half of it. Callers leave out the least relevant tools above `offered`.
   */
  getToolSchemaBudget(systemPromptTokens: number = 0): { counted: number; offered: number } {
    const counted = Math.max(0, Math.floor(this.getAvailableTokens(systemPromptTokens) / 2));
    return { counted, offered: counted + Math.floor(this.getReservedReplyTokens() / 2) };
  }

  /**
   * Get the model's estimated total context window.
   */
  getModelTokenLimit(): number {
    return this.getContextWindowTokens();
  }

  /**
   * Estimate how many output tokens remain for a request, given current input.
   */
  estimateMaxOutputTokens(messages: LLMMessage[], systemPrompt: string = ""): number {
    const inputTokens = Math.ceil(
      estimateTotalTokens(messages, systemPrompt) * this.tokenizerInflation,
    );
    return Math.max(1, this.getContextWindowTokens() - inputTokens);
  }

  /**
   * Compact messages to fit within token limit
   * Preserves recent messages and summarizes older ones
   */
  compactMessages(messages: LLMMessage[], systemPromptTokens: number = 0): LLMMessage[] {
    return this.compactMessagesWithMeta(messages, systemPromptTokens).messages;
  }

  compactMessagesWithMeta(
    messages: LLMMessage[],
    systemPromptTokens: number = 0,
  ): CompactionResult {
    const availableTokens = this.getAvailableTokens(systemPromptTokens);
    let currentTokens = estimateTotalTokens(messages);

    // If we're within limits, return as-is
    if (currentTokens <= availableTokens) {
      return {
        messages,
        meta: {
          availableTokens,
          originalTokens: currentTokens,
          truncatedToolResults: { didTruncate: false, count: 0, tokensAfter: currentTokens },
          removedMessages: { didRemove: false, count: 0, tokensAfter: currentTokens, messages: [] },
          kind: "none",
        },
      };
    }

    console.log(`Context too large (${currentTokens} tokens), compacting...`);

    // Strategy 1: Truncate large tool results
    const truncated = this.truncateLargeResultsWithMeta(messages);
    currentTokens = estimateTotalTokens(truncated.messages);

    if (currentTokens <= availableTokens) {
      console.log(`After truncating tool results: ${currentTokens} tokens`);
      return {
        messages: truncated.messages,
        meta: {
          availableTokens,
          originalTokens: estimateTotalTokens(messages),
          truncatedToolResults: {
            didTruncate: truncated.count > 0,
            count: truncated.count,
            tokensAfter: currentTokens,
          },
          removedMessages: { didRemove: false, count: 0, tokensAfter: currentTokens, messages: [] },
          kind: "tool_truncation_only",
        },
      };
    }

    // Strategy 2: Remove older message pairs (keep first and recent)
    const removed = this.removeOlderMessagesWithMeta(truncated.messages, availableTokens);
    currentTokens = estimateTotalTokens(removed.messages);

    console.log(`After compaction: ${currentTokens} tokens, ${removed.messages.length} messages`);
    return {
      messages: removed.messages,
      meta: {
        availableTokens,
        originalTokens: estimateTotalTokens(messages),
        truncatedToolResults: {
          didTruncate: truncated.count > 0,
          count: truncated.count,
          tokensAfter: estimateTotalTokens(truncated.messages),
        },
        removedMessages: {
          didRemove: removed.removedMessages.length > 0,
          count: removed.removedMessages.length,
          tokensAfter: currentTokens,
          messages: removed.removedMessages,
        },
        kind: removed.removedMessages.length > 0 ? "message_removal" : "tool_truncation_only",
      },
    };
  }

  /**
   * Truncate large tool results in messages
   */
  private truncateLargeResultsWithMeta(messages: LLMMessage[]): {
    messages: LLMMessage[];
    count: number;
  } {
    let truncatedCount = 0;
    const out = messages.map((msg) => {
      if (typeof msg.content === "string") return msg;

      // Check if this message has tool results
      const hasToolResults = msg.content.some((c) => c.type === "tool_result");
      if (!hasToolResults) return msg;

      // Truncate tool results
      const newContent = msg.content.map((content) => {
        if (content.type === "tool_result") {
          const next = truncateToolResult(content.content);
          if (next !== content.content) truncatedCount += 1;
          return {
            type: "tool_result" as const,
            tool_use_id: content.tool_use_id,
            content: next,
            ...(content.is_error ? { is_error: content.is_error } : {}),
          };
        }
        return content;
      }) as LLMMessage["content"];

      return { ...msg, content: newContent };
    });
    return { messages: out, count: truncatedCount };
  }

  /**
   * Remove older messages while preserving conversation flow
   */
  /**
   * Extract file paths referenced in a set of messages (for active-work context detection).
   */
  private extractFilePathsFromMessages(msgs: LLMMessage[]): Set<string> {
    const paths = new Set<string>();
    const pathRegex = /(?:\/[\w.@-]+){2,}(?:\.\w+)?/g;
    for (const msg of msgs) {
      const text =
        typeof msg.content === "string"
          ? msg.content
          : Array.isArray(msg.content)
            ? (
                msg.content as Array<{
                  type: string;
                  text?: string;
                  input?: unknown;
                  content?: string;
                }>
              )
                .map((c) => {
                  if (c.type === "text") return c.text || "";
                  if (c.type === "tool_use") return JSON.stringify(c.input || "");
                  if (c.type === "tool_result")
                    return typeof c.content === "string" ? c.content : "";
                  return "";
                })
                .join(" ")
            : "";
      const matches = text.match(pathRegex);
      if (matches) matches.forEach((p) => paths.add(p));
    }
    return paths;
  }

  /**
   * Check if a message references any of the given active file paths.
   */
  private messageReferencesActivePaths(msg: LLMMessage, activePaths: Set<string>): boolean {
    if (activePaths.size === 0) return false;
    const text =
      typeof msg.content === "string"
        ? msg.content
        : Array.isArray(msg.content)
          ? (
              msg.content as Array<{
                type: string;
                text?: string;
                input?: unknown;
                content?: string;
              }>
            )
              .map((c) => {
                if (c.type === "text") return c.text || "";
                if (c.type === "tool_use") return JSON.stringify(c.input || "");
                if (c.type === "tool_result") return typeof c.content === "string" ? c.content : "";
                return "";
              })
              .join(" ")
          : "";
    for (const path of activePaths) {
      if (text.includes(path)) return true;
    }
    return false;
  }

  private removeOlderMessagesWithMeta(
    messages: LLMMessage[],
    targetTokens: number,
  ): { messages: LLMMessage[]; removedMessages: LLMMessage[] } {
    if (messages.length <= 2) return { messages, removedMessages: [] };

    const groups = buildRetentionGroups(messages);
    const keep = new Set<RetentionGroup>([groups[0]]);
    let latestRequest: RetentionGroup | undefined;
    let latestExchange: RetentionGroup | undefined;
    for (const group of groups) {
      const first = group.messages[0];
      if (group.messages.some(isPinnedMessage)) keep.add(group);
      if (group.completedToolExchange) latestExchange = group;
      if (
        first.role === "user" &&
        !isPinnedMessage(first) &&
        !(
          Array.isArray(first.content) &&
          first.content.some((block) => block.type === "tool_result")
        ) &&
        messageTextForPinnedCheck(first).trim()
      ) {
        latestRequest = group;
      }
    }

    // The latest request and completed batch remain available even past the target.
    if (latestRequest) keep.add(latestRequest);
    if (latestExchange) keep.add(latestExchange);
    let currentTokens = Array.from(keep).reduce((sum, group) => sum + group.tokens, 0);

    const recentSliceStart = Math.max(1, messages.length - ACTIVE_PATH_CONTEXT_WINDOW);
    const activePaths = this.extractFilePathsFromMessages(messages.slice(recentSliceStart));
    const activeFileBudget = targetTokens * 0.15;
    let activeFileTokensUsed = 0;
    for (const group of groups) {
      if (group.start >= recentSliceStart) break;
      if (keep.has(group) || activeFileTokensUsed + group.tokens > activeFileBudget) continue;
      if (!group.messages.some((msg) => this.messageReferencesActivePaths(msg, activePaths)))
        continue;
      keep.add(group);
      activeFileTokensUsed += group.tokens;
      currentTokens += group.tokens;
    }

    for (let i = groups.length - 1; i > 0; i--) {
      const group = groups[i];
      if (keep.has(group)) continue;
      if (currentTokens + group.tokens > targetTokens) break;
      keep.add(group);
      currentTokens += group.tokens;
    }

    return {
      messages: groups.filter((group) => keep.has(group)).flatMap((group) => group.messages),
      removedMessages: groups
        .filter((group) => !keep.has(group))
        .flatMap((group) => group.messages),
    };
  }

  /**
   * Check if adding a message would exceed limits
   */
  wouldExceedLimit(
    currentMessages: LLMMessage[],
    newMessage: LLMMessage,
    systemPromptTokens: number = 0,
  ): boolean {
    const currentTokens = estimateTotalTokens(currentMessages);
    const newTokens = estimateMessageTokens(newMessage);
    const availableTokens = this.getAvailableTokens(systemPromptTokens);

    return currentTokens + newTokens > availableTokens;
  }

  /**
   * Get current context utilization as a ratio (0-1+).
   */
  getContextUtilization(
    messages: LLMMessage[],
    systemPromptTokens: number = 0,
  ): { currentTokens: number; availableTokens: number; utilization: number } {
    const currentTokens = estimateTotalTokens(messages);
    const availableTokens = this.getAvailableTokens(systemPromptTokens);
    return {
      currentTokens,
      availableTokens,
      utilization: availableTokens > 0 ? currentTokens / availableTokens : 0,
    };
  }

  /**
   * Proactive compaction: compact down to a target utilization (e.g. 55%)
   * rather than only compacting when the context exceeds the hard limit.
   * This frees ample slack for a comprehensive compaction summary.
   */
  proactiveCompactWithMeta(
    messages: LLMMessage[],
    systemPromptTokens: number = 0,
    targetUtilization: number = 0.55,
  ): CompactionResult {
    const availableTokens = this.getAvailableTokens(systemPromptTokens);
    const targetTokens = Math.floor(availableTokens * targetUtilization);
    let currentTokens = estimateTotalTokens(messages);
    const originalTokens = currentTokens;

    if (currentTokens <= targetTokens) {
      return {
        messages,
        meta: {
          availableTokens,
          originalTokens,
          truncatedToolResults: { didTruncate: false, count: 0, tokensAfter: currentTokens },
          removedMessages: { didRemove: false, count: 0, tokensAfter: currentTokens, messages: [] },
          kind: "none",
        },
      };
    }

    // Strategy 1: Truncate large tool results
    const truncated = this.truncateLargeResultsWithMeta(messages);
    currentTokens = estimateTotalTokens(truncated.messages);

    if (currentTokens <= targetTokens) {
      return {
        messages: truncated.messages,
        meta: {
          availableTokens,
          originalTokens,
          truncatedToolResults: {
            didTruncate: truncated.count > 0,
            count: truncated.count,
            tokensAfter: currentTokens,
          },
          removedMessages: { didRemove: false, count: 0, tokensAfter: currentTokens, messages: [] },
          kind: "tool_truncation_only",
        },
      };
    }

    // Strategy 2: Remove older messages down to targetTokens
    const removed = this.removeOlderMessagesWithMeta(truncated.messages, targetTokens);
    currentTokens = estimateTotalTokens(removed.messages);

    return {
      messages: removed.messages,
      meta: {
        availableTokens,
        originalTokens,
        truncatedToolResults: {
          didTruncate: truncated.count > 0,
          count: truncated.count,
          tokensAfter: estimateTotalTokens(truncated.messages),
        },
        removedMessages: {
          didRemove: removed.removedMessages.length > 0,
          count: removed.removedMessages.length,
          tokensAfter: currentTokens,
          messages: removed.removedMessages,
        },
        kind: removed.removedMessages.length > 0 ? "message_removal" : "tool_truncation_only",
      },
    };
  }
}
