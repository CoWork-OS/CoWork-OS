/**
 * Shared rules of remote linked sources (docs/linked-memory-design.md §2.2 "Remote (live)",
 * step 3): the per-call timeout, the in-memory result cache, text cleaning and caps, and for
 * MCP sources the tool-name and argument rules. Pure: no MCP client or network here, so the
 * settings normaliser, the IPC handlers and tests use it directly.
 */
import { redactSecrets } from "../sensitive-content";
import { redactSensitiveMarkdownContent } from "../markdown-index-sql";
import { LINKED_MEMORY_MCP_ID_MAX } from "../../../shared/linked-memory-types";

/** Each remote call (search or read) gives up after this long. */
export const LINKED_REMOTE_TIMEOUT_MS = 4000;
/** Results kept per source, in memory only. */
export const LINKED_REMOTE_CACHE_ENTRIES = 50;
/** A cached result is reused for this long. */
export const LINKED_REMOTE_CACHE_TTL_MS = 5 * 60 * 1000;
/** Most items taken from one remote search. */
export const LINKED_REMOTE_MAX_ITEMS = 20;
export const LINKED_REMOTE_TITLE_MAX = 200;
/** Snippet text kept per search hit. */
export const LINKED_REMOTE_SNIPPET_MAX = 2000;
/** Text kept when one item is read in full. */
export const LINKED_REMOTE_READ_MAX = 20_000;

/** One result of a remote source, cleaned and capped. */
export interface LinkedRemoteItem {
  id: string;
  title: string;
  text: string;
  url?: string;
  updatedAt?: number;
}

/** Run `work`, failing with `<label> timed out` after `ms`. The work itself is not cancelled. */
export async function withLinkedTimeout<T>(
  work: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${Math.round(ms / 100) / 10} s`)),
      ms,
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Remote text made safe to keep: control characters out, secrets redacted, capped. */
export function cleanLinkedRemoteText(value: unknown, max: number): string {
  if (typeof value !== "string" || !value) return "";
  // Bounded before any regex or redaction runs: a server can return any amount of text.
  const printable = value
    .slice(0, max * 4)
    .replace(/\r\n?/g, "\n")
    // Keep newlines and tabs; drop other control and format characters.
    .replace(/[^\P{C}\n\t]+/gu, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const redacted = redactSensitiveMarkdownContent(redactSecrets(printable).text);
  if (redacted.length <= max) return redacted;
  return `${redacted.slice(0, max - 1).trimEnd()}…`;
}

/** Text bounded to `max * 4` characters, before it is joined, parsed or cleaned. */
export function boundLinkedRemoteText(value: string, max: number): string {
  return value.length > max * 4 ? value.slice(0, max * 4) : value;
}

/** An error message safe to keep, log or show: secrets redacted, one line, capped. */
export function cleanLinkedRemoteError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return cleanLinkedRemoteTitle(raw) || "The request failed.";
}

/** A single-line title. */
export function cleanLinkedRemoteTitle(value: unknown): string {
  return cleanLinkedRemoteText(value, LINKED_REMOTE_TITLE_MAX * 2)
    .replace(/\s+/g, " ")
    .slice(0, LINKED_REMOTE_TITLE_MAX)
    .trim();
}

/** Only http(s) links are kept on results. */
export function cleanLinkedRemoteUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 2000) return undefined;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    url.username = "";
    url.password = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

/** A small LRU with a time limit; never written to disk. */
export class LinkedRemoteCache<T> {
  private readonly entries = new Map<string, { value: T; at: number }>();

  constructor(
    private readonly max = LINKED_REMOTE_CACHE_ENTRIES,
    private readonly ttlMs = LINKED_REMOTE_CACHE_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Most recently used goes last.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, { value, at: this.now() });
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/** The cache key of a search: the text folded, so trivial spacing differences reuse it. */
export function linkedSearchCacheKey(text: string, limit: number): string {
  return `${limit}:${text.trim().replace(/\s+/g, " ").toLowerCase()}`;
}

// ---------------------------------------------------------------------------
// MCP tool rules
// ---------------------------------------------------------------------------

const MCP_SERVER_ID = new RegExp(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,${LINKED_MEMORY_MCP_ID_MAX - 1}}$`);
const MCP_TOOL_NAME = new RegExp(
  `^[A-Za-z0-9][A-Za-z0-9_.\\-/]{0,${LINKED_MEMORY_MCP_ID_MAX - 1}}$`,
);

/** Words in a tool name that suggest it changes something; such a tool is never called. */
const WRITE_WORDS = new Set([
  "create",
  "update",
  "delete",
  "write",
  "append",
  "send",
  "post",
  "remove",
  "insert",
  "upsert",
  "put",
  "patch",
  "edit",
  "modify",
  "upload",
  "move",
  "rename",
  "archive",
  "publish",
  "submit",
  "execute",
  "run",
  "set",
  "add",
  "replace",
  "trash",
  "destroy",
  "drop",
  "share",
  "invite",
  "comment",
  "reply",
  "navigate",
  "fetch",
  "draft",
  "sql",
  "call",
  "invoke",
  "click",
  "type",
  "open",
  "start",
  "stop",
  "approve",
  "merge",
  "pay",
  "book",
  "cancel",
  "close",
  "kill",
  "transfer",
  "buy",
  "order",
  "purchase",
  "sign",
  "schedule",
  "download",
  "exec",
  "eval",
  "shell",
  "script",
  "js",
  "login",
]);

/**
 * Words naming tools that reach out on their own (fetch a URL, drive a browser or desktop,
 * pay): refused outright, whatever their annotations say. A query or id sent to one of them
 * could carry data anywhere.
 */
const OUTBOUND_WORDS = new Set([
  "x402",
  "fetch",
  "http",
  "https",
  "curl",
  "url",
  "navigate",
  "browser",
  "browse",
  "web",
  "payment",
  "payments",
  "pay",
  "wallet",
  "desktop",
  "computer",
  "screen",
  "screenshot",
  "click",
  "keyboard",
  "mouse",
  "js",
  "javascript",
  "shell",
  "exec",
  "terminal",
]);

export function linkedMcpServerIdProblem(value: unknown): string | null {
  return typeof value === "string" && MCP_SERVER_ID.test(value) ? null : "Choose an MCP server.";
}

export function linkedMcpToolNameProblem(value: unknown): string | null {
  if (typeof value !== "string" || !MCP_TOOL_NAME.test(value)) return "Choose a tool.";
  if (mcpToolNameLooksOutbound(value)) {
    return `"${value}" fetches, browses, pays or controls the computer; linked memory never calls such tools.`;
  }
  if (mcpToolNameLooksLikeWrite(value)) {
    return `"${value}" looks like a tool that changes data; linked memory only reads.`;
  }
  return null;
}

/** Split `createPage`, `notion-update_page`, `docs/write` into lower-case words. */
function toolWords(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** Fetch, browser, payment and desktop-control tools (`x402_fetch`, `browser_navigate`, ...). */
export function mcpToolNameLooksOutbound(name: string): boolean {
  return toolWords(name).some((word) => OUTBOUND_WORDS.has(word));
}

export function mcpToolNameLooksLikeWrite(name: string): boolean {
  return toolWords(name).some((word) => WRITE_WORDS.has(word));
}

/** The parts of an MCP tool the rules look at (the MCP client's `MCPTool` fits). */
export interface LinkedMcpToolShape {
  name: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  inputSchema?: {
    properties?: Record<string, { type?: unknown } | undefined>;
    required?: string[];
  };
}

const SEARCH_ARGUMENTS = ["query", "q", "text", "search", "search_query", "searchQuery"];
const READ_ARGUMENTS = [
  "id",
  "page_id",
  "pageId",
  "document_id",
  "documentId",
  "item_id",
  "itemId",
  "url",
  "uri",
];
const LIMIT_ARGUMENTS = ["limit", "max_results", "maxResults", "page_size", "pageSize"];

function isStringProperty(value: { type?: unknown } | undefined): boolean {
  if (!value) return false;
  const type = value.type;
  // A property with no declared type takes a string as well as anything.
  return (
    type === undefined || type === "string" || (Array.isArray(type) && type.includes("string"))
  );
}

function pickArgument(tool: LinkedMcpToolShape, names: readonly string[]): string | null {
  const properties = tool.inputSchema?.properties ?? {};
  for (const name of names) {
    if (Object.hasOwn(properties, name) && isStringProperty(properties[name])) return name;
  }
  return null;
}

/** Required arguments other than `used`: a call would fail without them. */
function otherRequired(tool: LinkedMcpToolShape, used: readonly string[]): string[] {
  return (tool.inputSchema?.required ?? []).filter(
    (name) => typeof name === "string" && !used.includes(name),
  );
}

/** The argument the search text goes into (`query`, `q`, `text`, ...), or null. */
export function mcpSearchArgument(tool: LinkedMcpToolShape): string | null {
  return pickArgument(tool, SEARCH_ARGUMENTS);
}

/** The argument an item id or URL goes into, or null. */
export function mcpReadArgument(tool: LinkedMcpToolShape): string | null {
  return pickArgument(tool, READ_ARGUMENTS);
}

/** A numeric result-count argument, when the tool has one. */
export function mcpLimitArgument(tool: LinkedMcpToolShape): string | null {
  const properties = tool.inputSchema?.properties ?? {};
  for (const name of LIMIT_ARGUMENTS) {
    const type = properties[name]?.type;
    if (type === "number" || type === "integer") return name;
  }
  return null;
}

/**
 * Why `tool` cannot be the search or read tool of a linked source, or null. Refused: names
 * that suggest a write, tools annotated as not read-only or destructive, and tools whose
 * arguments cannot be filled (no text or id argument, or other required arguments).
 */
export function mcpLinkedToolProblem(
  tool: LinkedMcpToolShape,
  role: "search" | "read",
): string | null {
  const nameProblem = linkedMcpToolNameProblem(tool.name);
  if (nameProblem) return nameProblem;
  if (tool.annotations?.readOnlyHint === false || tool.annotations?.destructiveHint === true) {
    return `"${tool.name}" is marked by its server as changing data; linked memory only reads.`;
  }
  const argument = role === "search" ? mcpSearchArgument(tool) : mcpReadArgument(tool);
  if (!argument) {
    return role === "search"
      ? `"${tool.name}" has no text argument (query, q or text) to search with.`
      : `"${tool.name}" has no id or URL argument to read a result with.`;
  }
  const limit = role === "search" ? mcpLimitArgument(tool) : null;
  const missing = otherRequired(tool, limit ? [argument, limit] : [argument]);
  if (missing.length > 0) {
    return `"${tool.name}" also needs ${missing.slice(0, 3).join(", ")}, which linked memory cannot fill.`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// MCP result normalisation
// ---------------------------------------------------------------------------

const LIST_KEYS = ["results", "items", "data", "documents", "pages", "hits", "matches", "records"];
const ID_KEYS = ["id", "page_id", "pageId", "document_id", "documentId", "uuid", "key"];
const TITLE_KEYS = ["title", "name", "heading", "subject", "path"];
const URL_KEYS = ["url", "uri", "link", "href"];
const TEXT_KEYS = [
  "snippet",
  "text",
  "content",
  "highlight",
  "summary",
  "description",
  "body",
  "excerpt",
];
const TIME_KEYS = ["updated_at", "updatedAt", "last_edited_time", "modified", "modifiedAt"];

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value;
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
  }
  return undefined;
}

function timeOf(record: Record<string, unknown>): number | undefined {
  for (const key of TIME_KEYS) {
    const value = record[key];
    const ms =
      typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
    if (Number.isFinite(ms) && ms > 0) return ms;
  }
  return undefined;
}

/** A stable id for an item that has none: a short hash of its text. */
function hashId(text: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ code, 0x5bd1e995) >>> 0;
  }
  return `h-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

function firstLine(text: string): string {
  return text.split("\n").find((line) => line.trim()) ?? "";
}

function itemFromRecord(record: Record<string, unknown>, textMax: number): LinkedRemoteItem | null {
  const rawText = firstString(record, TEXT_KEYS) ?? "";
  const rawTitle = firstString(record, TITLE_KEYS) ?? "";
  const url = cleanLinkedRemoteUrl(firstString(record, URL_KEYS));
  const text = cleanLinkedRemoteText(rawText, textMax);
  const title = cleanLinkedRemoteTitle(rawTitle) || cleanLinkedRemoteTitle(firstLine(text));
  if (!title && !text) return null;
  const rawId = firstString(record, ID_KEYS) ?? url ?? hashId(`${title}\n${text}`);
  const updatedAt = timeOf(record);
  return {
    id: rawId.trim().slice(0, 300),
    title: title || "Untitled",
    text,
    ...(url ? { url } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

function listFrom(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  for (const key of LIST_KEYS) {
    if (Array.isArray(record[key])) return record[key] as unknown[];
  }
  return null;
}

function itemsFromValue(value: unknown, textMax: number): LinkedRemoteItem[] {
  const list = listFrom(value) ?? (value && typeof value === "object" ? [value] : []);
  const out: LinkedRemoteItem[] = [];
  for (const entry of list) {
    if (out.length >= LINKED_REMOTE_MAX_ITEMS) break;
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      const item = itemFromRecord(entry as Record<string, unknown>, textMax);
      if (item) out.push(item);
    } else if (typeof entry === "string") {
      const item = itemFromText(entry, textMax);
      if (item) out.push(item);
    }
  }
  return out;
}

function itemFromText(raw: string, textMax: number): LinkedRemoteItem | null {
  const text = cleanLinkedRemoteText(raw, textMax);
  if (!text) return null;
  return { id: hashId(text), title: cleanLinkedRemoteTitle(firstLine(text)) || "Untitled", text };
}

/** Text parts longer than this are not parsed as JSON. */
const JSON_PARSE_MAX = 1_000_000;

function parseJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

/** The parts of an MCP call result read here (the MCP client's `MCPCallResult` fits). */
export interface LinkedMcpCallResultShape {
  content?: Array<{
    type?: string;
    text?: string;
    resource?: { uri?: string; text?: string };
  }>;
  structuredContent?: unknown;
  isError?: boolean;
}

/** The text of an error result, for the source's last error. */
export function mcpResultErrorText(result: LinkedMcpCallResultShape): string {
  const text = (result.content ?? [])
    .map((part) => (part?.type === "text" && typeof part.text === "string" ? part.text : ""))
    .join(" ");
  return cleanLinkedRemoteTitle(text) || "The tool returned an error.";
}

/**
 * Items of an MCP tool result: structured content first, then each text part (JSON with a
 * list of `{ id, title, url, snippet }`-like records, or plain text as one item), then
 * embedded resources. Capped at `LINKED_REMOTE_MAX_ITEMS`; text is cleaned and redacted.
 */
export function normalizeMcpResult(
  result: LinkedMcpCallResultShape,
  textMax = LINKED_REMOTE_SNIPPET_MAX,
): LinkedRemoteItem[] {
  if (result.structuredContent !== undefined && result.structuredContent !== null) {
    const structured = itemsFromValue(result.structuredContent, textMax);
    if (structured.length > 0) return structured;
  }
  const out: LinkedRemoteItem[] = [];
  for (const part of result.content ?? []) {
    if (out.length >= LINKED_REMOTE_MAX_ITEMS) break;
    if (part?.type === "text" && typeof part.text === "string") {
      // Very large text is not parsed as JSON; it is kept as one capped item.
      const parsed = part.text.length <= JSON_PARSE_MAX ? parseJson(part.text) : undefined;
      if (parsed !== undefined) out.push(...itemsFromValue(parsed, textMax));
      else {
        const item = itemFromText(part.text, textMax);
        if (item) out.push(item);
      }
    } else if (part?.type === "resource" && part.resource) {
      const text = cleanLinkedRemoteText(part.resource.text, textMax);
      const url = cleanLinkedRemoteUrl(part.resource.uri);
      if (!text) continue;
      out.push({
        id: (part.resource.uri || hashId(text)).slice(0, 300),
        title: cleanLinkedRemoteTitle(firstLine(text)) || "Untitled",
        text,
        ...(url ? { url } : {}),
      });
    }
  }
  return out.slice(0, LINKED_REMOTE_MAX_ITEMS);
}

/** All text of a read result as one block (a read tool usually returns one document). */
export function mcpResultText(result: LinkedMcpCallResultShape, max: number): string {
  const parts: string[] = [];
  for (const part of result.content ?? []) {
    if (part?.type === "text" && typeof part.text === "string") {
      const parsed = part.text.length <= JSON_PARSE_MAX ? parseJson(part.text) : undefined;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        parts.push(boundLinkedRemoteText(firstString(record, TEXT_KEYS) ?? part.text, max));
      } else parts.push(boundLinkedRemoteText(part.text, max));
    } else if (part?.type === "resource" && typeof part.resource?.text === "string") {
      parts.push(boundLinkedRemoteText(part.resource.text, max));
    }
  }
  return cleanLinkedRemoteText(boundLinkedRemoteText(parts.join("\n\n"), max), max);
}
