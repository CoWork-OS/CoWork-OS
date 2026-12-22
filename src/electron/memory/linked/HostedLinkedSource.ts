/**
 * Shared base of the hosted memory presets reached over HTTP with their own API key
 * (docs/linked-memory-design.md step 4): `SupermemoryLinkedSource` and `LettaLinkedSource`.
 *
 * Each subclass names exactly one documented, read-only search request; nothing else is ever
 * sent. Rules, as for the step 3 Notion source:
 * - 4 s per call (an AbortController cancels the request), an in-memory LRU, no disk cache;
 * - redirects are refused (`redirect: "error"`, and any 3xx or other-origin answer fails), so
 *   the key never follows a redirect to another host;
 * - results are cleaned, redacted and capped; reading a result returns only the item an
 *   earlier search returned and that is still cached (no second endpoint is called);
 * - one 4 s timer covers headers and body; the body is read in chunks counted in bytes, refused
 *   up front when its declared length is over 2 MB and cancelled as soon as it passes 2 MB or
 *   the timer fires, so a hostile server cannot stream unbounded data into the main process;
 * - the API key (or the vault reference it is read from) comes from the linked memory secret
 *   store at call time and goes only into the Authorization header, and only over https.
 *   Error text is scrubbed of the key, redacted and capped before it is kept (`lastError`,
 *   shown on the settings card) or logged. What is rethrown, and may reach the agent through
 *   recall's lane errors, never holds text the server wrote: only the service, an HTTP status
 *   or CoWork's own message.
 */
import type { LinkedMemorySourceKind } from "../../../shared/linked-memory-types";
import { termCoverage } from "../../database/fts-query";
import { resolveSecretValue } from "../../security/secret-references/resolver";
import type { LinkedNoteSection } from "./linked-markdown";
import { linkedRemoteItemFile, parseLinkedRemoteItemFile } from "./linked-memory-refs";
import {
  LINKED_REMOTE_MAX_ITEMS,
  LINKED_REMOTE_TIMEOUT_MS,
  LinkedRemoteCache,
  cleanLinkedRemoteError,
  linkedSearchCacheKey,
  withLinkedTimeout,
  type LinkedRemoteItem,
} from "./linked-remote";
import { scrubLinkedKey } from "./linked-hosted";
import type {
  LinkedNotesSource,
  LinkedRemoteInfo,
  LinkedSearchHit,
  LinkedSourceSnapshot,
} from "./LocalNotesSource";

/** A response body larger than this many bytes is refused; its download is cancelled. */
export const LINKED_HOSTED_RESPONSE_MAX = 2_000_000;

/** The subset of `fetch` the hosted sources use (a fake in tests). */
export type LinkedFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface HostedLinkedSourceOptions {
  id: string;
  name: string;
  allowInChannels?: boolean;
  /** The stored API key or vault reference of this source, or undefined. */
  loadKey: () => string | undefined;
  /** Turns a vault reference into the key (default the secret reference resolver). */
  resolveKey?: (value: string) => Promise<string | undefined>;
  fetch?: LinkedFetch;
  timeoutMs?: number;
  now?: () => number;
}

/** The single request a source sends for a search. */
export interface HostedSearchRequest {
  url: string;
  method: "GET" | "POST";
  body?: unknown;
}

export abstract class HostedLinkedSource implements LinkedNotesSource {
  readonly id: string;
  readonly name: string;
  abstract readonly kind: LinkedMemorySourceKind;
  readonly remote: LinkedRemoteInfo;
  protected readonly timeoutMs: number;
  private readonly searches: LinkedRemoteCache<LinkedRemoteItem[]>;
  private readonly items: LinkedRemoteCache<LinkedRemoteItem>;
  private lastError: string | undefined;
  private lastSuccessAt: number | null = null;
  private disposed = false;
  private readonly now: () => number;

  constructor(
    protected readonly options: HostedLinkedSourceOptions,
    readonly service: string,
  ) {
    this.id = options.id;
    this.name = options.name;
    this.remote = { service, allowInChannels: options.allowInChannels === true };
    this.timeoutMs = options.timeoutMs ?? LINKED_REMOTE_TIMEOUT_MS;
    this.now = options.now ?? Date.now;
    this.searches = new LinkedRemoteCache(undefined, undefined, this.now);
    this.items = new LinkedRemoteCache(200, undefined, this.now);
  }

  /** Whether a search can run without a key (a self-hosted Letta server). */
  protected keyRequired(): boolean {
    return true;
  }

  /** The one documented search request for `query`. */
  protected abstract searchRequest(query: string, count: number): HostedSearchRequest;

  /** Items of a search response body (already parsed JSON). */
  protected abstract parseSearch(data: unknown): LinkedRemoteItem[];

  snapshot(): LinkedSourceSnapshot {
    const base = {
      files: 0,
      sections: 0,
      truncated: false,
      lastIndexedAt: this.lastSuccessAt,
      service: this.service,
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
    if (this.keyRequired() && !this.hasKey()) {
      return {
        ...base,
        state: "not_connected",
        problem: `No ${this.service} API key is stored. Use Replace key to add one.`,
      };
    }
    return { ...base, state: "ready" };
  }

  warm(): void {}

  async refresh(): Promise<LinkedSourceSnapshot> {
    this.searches.clear();
    this.items.clear();
    this.lastError = undefined;
    return this.snapshot();
  }

  async search(text: string, limit: number): Promise<LinkedSearchHit[]> {
    const query = text.trim().slice(0, 300);
    if (!query || this.disposed) return [];
    const count = Math.max(1, Math.min(LINKED_REMOTE_MAX_ITEMS, Math.floor(limit)));
    const key = linkedSearchCacheKey(query, count);
    const cached = this.searches.get(key);
    if (cached) return this.toHits(cached, query);
    const data = await this.send(() => this.searchRequest(query, count));
    const items = this.parseSearch(data)
      .filter((item) => linkedRemoteItemFile(item.id) !== null)
      .slice(0, count);
    this.searches.set(key, items);
    for (const item of items) this.items.set(item.id, item);
    return this.toHits(items, query);
  }

  /** Only an item an earlier search returned, from the cache; no request is sent. */
  async readSection(
    file: string,
    index: number,
  ): Promise<{ file: string; section: LinkedNoteSection; mtimeMs: number } | null> {
    if (index !== 0 || this.disposed) return null;
    const id = parseLinkedRemoteItemFile(file);
    if (!id) return null;
    const item = this.items.get(id);
    if (!item) return null;
    return { file, section: this.sectionOf(item), mtimeMs: item.updatedAt ?? 0 };
  }

  async readPinnedText(): Promise<null> {
    return null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.searches.clear();
    this.items.clear();
  }

  // ---------------------------------------------------------------------------

  private hasKey(): boolean {
    try {
      return Boolean(this.options.loadKey());
    } catch {
      return false;
    }
  }

  private async apiKey(): Promise<string | undefined> {
    const stored = this.options.loadKey();
    if (!stored) return undefined;
    const resolve = this.options.resolveKey ?? resolveSecretValue;
    return (await resolve(stored)) || undefined;
  }

  /**
   * Send the request and return its parsed JSON body. One timer covers the whole exchange,
   * headers and body: when it fires, the request is aborted and the body read cancelled.
   *
   * A failure is kept in full (key scrubbed, redacted, capped) as `lastError` for the settings
   * card. What is rethrown, and so may reach the agent through recall's lane errors, never
   * carries text the server wrote: only the service name, an HTTP status or CoWork's own words.
   */
  private async send(build: () => HostedSearchRequest): Promise<unknown> {
    let key: string | undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const request = build();
      key = await this.apiKey();
      if (!key && this.keyRequired()) {
        throw new Error(`No ${this.service} API key is stored. Use Replace key to add one.`);
      }
      if (key && new URL(request.url).protocol !== "https:") {
        // A key only ever travels over https; a loopback http server must run without one.
        throw new Error(`Use https to send an API key to ${this.service}.`);
      }
      const data = await withLinkedTimeout(
        this.fetchJson(request, key, controller.signal),
        this.timeoutMs,
        this.service,
      );
      this.lastError = undefined;
      this.lastSuccessAt = this.now();
      return data;
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      this.lastError = cleanLinkedRemoteError(scrubLinkedKey(raw, key));
      const shown =
        error instanceof HostedRequestError
          ? cleanLinkedRemoteError(scrubLinkedKey(error.publicMessage, key))
          : this.lastError;
      throw new Error(`${this.name}: ${shown}`);
    } finally {
      clearTimeout(timer);
      // Stops a download still running after a timeout or a failure (no effect once done).
      controller.abort();
    }
  }

  private async fetchJson(
    request: HostedSearchRequest,
    key: string | undefined,
    signal: AbortSignal,
  ): Promise<unknown> {
    const target = new URL(request.url);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (key) headers.Authorization = `Bearer ${key}`;
    if (request.body !== undefined) headers["Content-Type"] = "application/json";
    const timedOut = () =>
      new Error(`${this.service} timed out after ${Math.round(this.timeoutMs / 100) / 10} s`);
    let response: Response;
    try {
      response = await (this.options.fetch ?? fetch)(target.toString(), {
        method: request.method,
        headers,
        ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        // The key must never follow a redirect: fetch fails instead of following one.
        redirect: "error",
        credentials: "omit",
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw timedOut();
      throw new HostedRequestError(
        `${this.service} could not be reached: ${error instanceof Error ? error.message : String(error)}`,
        `${this.service} could not be reached.`,
      );
    }
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      await cancelBody(response);
      throw new Error(`${this.service} answered with a redirect, which is not followed.`);
    }
    if (response.url) {
      let origin = "";
      try {
        origin = new URL(response.url).origin;
      } catch {
        origin = "";
      }
      if (origin && origin !== target.origin) {
        await cancelBody(response);
        throw new Error(`${this.service} answered from another address, which is not used.`);
      }
    }
    let text: string;
    try {
      text = await readBoundedText(response, LINKED_HOSTED_RESPONSE_MAX, signal);
    } catch (error) {
      if (error instanceof ResponseTooLargeError) {
        throw new Error(`${this.service} sent a response that is too large.`);
      }
      if (signal.aborted) throw timedOut();
      throw new HostedRequestError(
        `${this.service} response could not be read: ${error instanceof Error ? error.message : String(error)}`,
        `${this.service} response could not be read.`,
      );
    }
    if (!response.ok) {
      const detail = errorDetail(text);
      // The server's own message is kept for the settings card only.
      throw new HostedRequestError(
        `${this.service} returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
        `${this.service} returned HTTP ${response.status}.`,
      );
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(`${this.service} sent a response that is not JSON.`);
    }
  }

  private toHits(items: LinkedRemoteItem[], query: string): LinkedSearchHit[] {
    const hits: LinkedSearchHit[] = [];
    items.forEach((item, rank) => {
      const file = linkedRemoteItemFile(item.id);
      if (!file) return;
      const section = this.sectionOf(item);
      const coverage = Math.max(termCoverage(section.searchText, query), 0.5 / (1 + rank));
      hits.push({ file, section, coverage, mtimeMs: item.updatedAt ?? 0 });
    });
    return hits;
  }

  private sectionOf(item: LinkedRemoteItem): LinkedNoteSection {
    return {
      index: 0,
      title: item.title,
      text: item.text || item.title,
      line: 1,
      searchText: `${item.title}\n${item.text}`,
    };
  }
}

/**
 * A request failure whose full message holds text from the server or the network stack. Only
 * `publicMessage` (CoWork's own words and the HTTP status) is rethrown.
 */
class HostedRequestError extends Error {
  constructor(
    message: string,
    readonly publicMessage: string,
  ) {
    super(message);
  }
}

class ResponseTooLargeError extends Error {}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Nothing more to stop.
  }
}

/**
 * The body as text, read chunk by chunk and counted in bytes: refused up front when its
 * declared length is over `max`, cancelled as soon as more than `max` bytes arrive, and
 * cancelled when `signal` aborts (even if the fetch implementation ignores the signal).
 */
export async function readBoundedText(
  response: Response,
  max: number,
  signal: AbortSignal,
): Promise<string> {
  const declared = Number(response.headers.get("content-length") ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    await cancelBody(response);
    throw new ResponseTooLargeError();
  }
  if (!response.body) return "";
  if (signal.aborted) {
    await cancelBody(response);
    throw new Error("aborted");
  }
  const reader = response.body.getReader();
  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) throw new Error("aborted");
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new ResponseTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/** A short message from an error body (`message`, `error`, `detail`), before cleaning. */
function errorDetail(text: string): string {
  const bounded = text.slice(0, 4000);
  try {
    const parsed = JSON.parse(bounded) as unknown;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      for (const key of ["message", "error", "detail"]) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) return value.slice(0, 300);
        if (value && typeof value === "object") {
          const nested = (value as Record<string, unknown>).message;
          if (typeof nested === "string" && nested.trim()) return nested.slice(0, 300);
        }
      }
    }
  } catch {
    // Not JSON: a short plain-text body is used as is.
  }
  return bounded.trim().startsWith("<") ? "" : bounded.slice(0, 300);
}

/** The first non-empty line of `text`. */
export function firstLineOf(text: string): string {
  return text.split("\n").find((line) => line.trim()) ?? "";
}

/** A timestamp in ms, or undefined. */
export function timeOf(value: unknown): number | undefined {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : undefined;
}
