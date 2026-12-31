/**
 * Requests to a provider's API: one fixed https host, no redirects, a time and size limit, and
 * errors in our own words. A key is only ever put into the request's header.
 */
import { STUDIO_CLOUD_LABELS, type StudioCloudId } from "../../../../shared/studio";
import { ProviderError } from "./types";

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** What the adapters share; tests hand in a fake `fetch` and a `pause` that returns at once. */
export interface ProviderDeps {
  fetch: FetchLike;
  /** Read for every request, so a changed key counts from the next one on. */
  key: () => string;
  now: () => number;
  pause: (ms: number) => Promise<void>;
}

export interface ProviderHttpOptions extends ProviderDeps {
  cloud: StudioCloudId;
  origin: string;
  authorize: (key: string) => Record<string, string>;
  /** Shortest time between two requests, where the provider limits them that tightly. */
  gapMs?: number;
  /** A clearer reading of a refusal than its status alone allows. */
  explain?: (status: number, body: unknown) => ProviderError | undefined;
}

export interface ProviderCall {
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
}

const TIMEOUT_MS = 20_000;
const MAX_ANSWER_BYTES = 8 * 1024 * 1024;
/** A longer wait is left to the next round of the caller. */
const MAX_RETRY_WAIT_MS = 15_000;

export class ProviderHttp {
  private readonly label: string;
  private turn: Promise<void> = Promise.resolve();
  private lastSentAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly options: ProviderHttpOptions) {
    if (new URL(options.origin).protocol !== "https:") throw new Error("Providers need https.");
    this.label = STUDIO_CLOUD_LABELS[options.cloud];
  }

  /** The parsed JSON answer, or undefined when it was empty. */
  async call(call: ProviderCall): Promise<unknown> {
    try {
      return await this.once(call);
    } catch (error) {
      // Only reads are repeated. A second launch could be a second machine.
      const wait = error instanceof ProviderError ? error.retryAfterMs : undefined;
      if (
        call.method !== "GET" ||
        !(error instanceof ProviderError) ||
        error.kind !== "rate_limited" ||
        (wait ?? 0) > MAX_RETRY_WAIT_MS
      ) {
        throw error;
      }
      await this.options.pause(wait ?? 2_000);
      return this.once(call);
    }
  }

  private async once(call: ProviderCall): Promise<unknown> {
    const url = new URL(call.path, this.options.origin);
    if (url.origin !== new URL(this.options.origin).origin) {
      throw new ProviderError("refused", `${this.label} can't be asked at this address.`);
    }
    for (const [name, value] of Object.entries(call.query ?? {})) url.searchParams.set(name, value);
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...call.headers,
      ...this.options.authorize(this.options.key()),
    };
    if (call.body !== undefined) headers["Content-Type"] = "application/json";
    await this.waitTurn();

    const stop = new AbortController();
    const abort = () => stop.abort();
    if (call.signal?.aborted) abort();
    call.signal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, call.timeoutMs ?? TIMEOUT_MS);
    const stopped = new Promise<never>((_, reject) => {
      const fail = () => reject(new Error("stopped"));
      if (stop.signal.aborted) fail();
      else stop.signal.addEventListener("abort", fail, { once: true });
    });
    stopped.catch(() => undefined);
    try {
      const response = await Promise.race([
        this.options.fetch(url.toString(), {
          method: call.method,
          headers,
          body: call.body === undefined ? undefined : JSON.stringify(call.body),
          // Followed, a redirect could carry the key to another host.
          redirect: "manual",
          signal: stop.signal,
        }),
        stopped,
      ]);
      const text = await Promise.race([readLimited(response), stopped]);
      return this.answer(response, text);
    } catch (error) {
      if (error instanceof ProviderError) throw error;
      // The cause can name addresses and headers, so it stays out of the message.
      throw new ProviderError("unavailable", `${this.label} did not answer.`);
    } finally {
      clearTimeout(timer);
      call.signal?.removeEventListener("abort", abort);
    }
  }

  private answer(response: Response, text: string): unknown {
    const { status } = response;
    let body: unknown;
    let readable = true;
    try {
      body = text.trim() ? JSON.parse(text) : undefined;
    } catch {
      readable = false;
    }
    if (status >= 200 && status < 300) {
      if (!readable) throw this.unreadable();
      return body;
    }
    const explained = this.options.explain?.(status, body);
    if (explained) throw explained;
    throw describeStatus(this.label, status, retryAfter(response, this.options.now()));
  }

  /** For an answer that arrived but doesn't have the promised shape. */
  unreadable(): ProviderError {
    return new ProviderError("unavailable", `${this.label} sent an answer CoWork OS can't read.`);
  }

  private waitTurn(): Promise<void> {
    const gap = this.options.gapMs;
    if (!gap) return Promise.resolve();
    this.turn = this.turn.then(async () => {
      const wait = this.lastSentAt + gap - this.options.now();
      // A clock that was set back must not turn into a long wait.
      if (wait > 0) await this.options.pause(Math.min(wait, gap));
      this.lastSentAt = this.options.now();
    });
    return this.turn;
  }
}

export function describeStatus(
  label: string,
  status: number,
  retryAfterMs?: number,
): ProviderError {
  if (status === 401) {
    return new ProviderError("auth", `${label} does not accept the saved key.`);
  }
  if (status === 402) {
    return new ProviderError("balance", `Your ${label} account has too little credit.`);
  }
  if (status === 403) {
    return new ProviderError("auth", `The saved ${label} key is not allowed to do this.`);
  }
  if (status === 404) return new ProviderError("not_found", `${label} does not know this.`);
  if (status === 409) {
    return new ProviderError("conflict", `${label} refused this in the present state.`);
  }
  if (status === 429) {
    return new ProviderError(
      "rate_limited",
      `${label} gets too many requests from this account. Try again in a minute.`,
      "refused",
      retryAfterMs,
    );
  }
  if (status >= 400 && status < 500 && status !== 408) {
    return new ProviderError("refused", `${label} refused the request (${status}).`);
  }
  return new ProviderError("unavailable", `${label} has a problem right now (${status}).`);
}

function retryAfter(response: Response, now: number): number | undefined {
  const raw = response.headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  const ms = Number.isFinite(seconds) ? seconds * 1_000 : Date.parse(raw) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : undefined;
}

async function readLimited(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_ANSWER_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new Error("too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// ---- Small things all adapters need ----------------------------------------------------------

/** A label from a provider as one short line without control characters. */
export function plainText(value: string, limit = 80): string {
  return value
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);
}

export function timeOf(value: string | null | undefined): number | undefined {
  const at = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

export function offerId(cloud: StudioCloudId, ...parts: string[]): string {
  return [cloud, ...parts.map(encodeURIComponent)].join("/");
}

export function offerParts(cloud: StudioCloudId, id: string, count: number): string[] {
  const [prefix, ...parts] = id.split("/");
  if (prefix !== cloud || parts.length !== count) throw new Error("That offer is not known.");
  return parts.map(decodeURIComponent);
}

/**
 * Whether a card has ray tracing cores, which OptiX needs to draw Cycles pictures fast. Null
 * for cards this table does not know, so the window can say so instead of guessing.
 */
export function hasRayTracing(model: string): boolean | null {
  const name = model.toUpperCase();
  const words = name.split(/[^A-Z0-9]+/);
  const without = ["A100", "H100", "H200", "B200", "B300", "GH200", "GB200", "GB300", "V100"];
  if (words.some((word) => without.some((card) => word.startsWith(card)))) return false;
  if (name.includes("RTX")) return true;
  const cores = ["A6000", "A5000", "A4500", "A4000", "L40", "L40S", "A40", "A10", "A10G", "L4"];
  if (words.some((word) => cores.includes(word))) return true;
  return null;
}
