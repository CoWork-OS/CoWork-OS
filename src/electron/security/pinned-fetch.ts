import { externalFetch, dispatchExternal } from "../agent/runtime/external-action";
import { Agent as HttpAgent } from "http";
import { Agent as HttpsAgent } from "https";
import { promises as dns } from "dns";
import { isIP } from "net";
import { finished, type Readable } from "stream";
import { loadPolicies } from "../admin/policies";
import { domainMatches } from "./network-policy";
import { fetch as nodeFetch } from "node-fetch/node";
import {
  assertResolvedHostAllowed,
  isBlockedInternalHost,
  normalizeHostname,
} from "./address-classes";

/** True when HTTP(S)_PROXY applies to this URL (respecting NO_PROXY). */
export function usesEnvProxy(endpoint: URL): boolean {
  const env = process.env;
  const proxy =
    endpoint.protocol === "https:"
      ? env.HTTPS_PROXY || env.https_proxy
      : env.HTTP_PROXY || env.http_proxy;
  if (!proxy) return false;
  const host = normalizeHostname(endpoint.hostname);
  const noProxy = (env.NO_PROXY || env.no_proxy || "").toLowerCase().split(/[\s,]+/);
  return !noProxy.some((raw) => {
    if (raw === "*") return true;
    const entry = raw.replace(/:\d+$/, "").replace(/^\*?\./, "");
    return Boolean(entry) && (host === entry || host.endsWith(`.${entry}`));
  });
}

type PinnedAddress = { address: string; family: number };

// Reuse connections to the same validated address set; DNS is still checked per request.
const MAX_CACHED_AGENTS = 64;
const agents = new Map<string, HttpAgent>();

function getPinnedAgent(endpoint: URL, hostname: string, addresses: PinnedAddress[]): HttpAgent {
  const key = `${endpoint.protocol}|${hostname}|${JSON.stringify(addresses)}`;
  const cached = agents.get(key);
  if (cached) return cached;
  const Agent = endpoint.protocol === "https:" ? HttpsAgent : HttpAgent;
  const agent = new Agent({
    keepAlive: true,
    // Return every validated address so Node can fall back between families.
    lookup: (_hostname, options, callback) => {
      const family = options.family === "IPv4" ? 4 : options.family === "IPv6" ? 6 : options.family;
      const matching = family ? addresses.filter((entry) => entry.family === family) : [];
      const candidates = matching.length ? matching : addresses;
      if (options.all) callback(null, candidates);
      else callback(null, candidates[0].address, candidates[0].family);
    },
  });
  agents.set(key, agent);
  if (agents.size > MAX_CACHED_AGENTS) {
    const [oldestKey, oldest] = agents.entries().next().value as [string, HttpAgent];
    agents.delete(oldestKey);
    oldest.destroy();
  }
  return agent;
}

async function resolveAddresses(hostname: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  let abort: (() => void) | undefined;
  try {
    return await Promise.race([
      dns.lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        abort = () => reject(signal?.reason || new DOMException("Request aborted", "AbortError"));
        signal?.addEventListener("abort", abort, { once: true });
      }),
    ]);
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

/** Bind the DNS validation to the socket lookup, preserving Host and TLS SNI. */
export async function pinnedFetch(
  url: string,
  init: RequestInit,
  requirePinnedDestination = false,
  /** Callers that carry user credentials to third parties (PACT) can refuse loopback too. */
  options: { allowLoopback?: boolean } = {},
): Promise<Response> {
  const allowLoopback = options.allowLoopback !== false;
  const endpoint = new URL(url);
  if (!["http:", "https:"].includes(endpoint.protocol))
    throw new Error("Only HTTP and HTTPS URLs are supported");
  const hostname = normalizeHostname(endpoint.hostname);
  const explicitlyAllowedInternal = (
    loadPolicies().runtime.network.allowedInternalHosts ?? []
  ).some((pattern) => domainMatches(hostname, pattern));
  if (!explicitlyAllowedInternal && isBlockedInternalHost(hostname, allowLoopback))
    throw new Error(`Refusing to connect to internal host ${hostname}`);
  if (usesEnvProxy(endpoint)) {
    if (requirePinnedDestination)
      throw new Error(
        "Browser requests require destination pinning; environment proxies are unsupported",
      );
    // The proxy resolves and connects, so pinning a local lookup cannot apply.
    // Keep the global (EnvHttpProxyAgent) transport and its lenient DNS check.
    if (!explicitlyAllowedInternal) await assertResolvedHostAllowed(hostname);
    init.signal?.throwIfAborted();
    return externalFetch(url, { ...init, redirect: "manual" });
  }
  const addresses = await resolvePinnedAddresses(url, init.signal || undefined, {
    allowLoopback,
  });
  const agent = getPinnedAgent(endpoint, hostname, addresses);
  // The existing node-fetch alias's /node entry always uses the Node transport,
  // which supports a custom Agent. Native global fetch would ignore this option.
  const response = await dispatchExternal(() =>
    nodeFetch(url, { ...init, redirect: "manual", agent } as RequestInit),
  );
  const body = response.body as unknown as Readable | null;
  const noBody = init.method?.toUpperCase() === "HEAD" || [204, 205, 304].includes(response.status);
  if (noBody) body?.destroy();
  const headers = new Headers();
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") headers.append(key, value);
  });
  for (const cookie of (response.headers as unknown as { raw(): Record<string, string[]> }).raw()[
    "set-cookie"
  ] ?? [])
    headers.append("set-cookie", cookie);
  return new Response(body && !noBody ? toCancelSafeWebStream(body) : null, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * Adapt a node-fetch body to a web stream that can be cancelled unread.
 * Readable.toWeb's pull() schedules a resume that still flushes buffered chunks
 * after cancel() destroys the stream; its enqueue into the closed controller
 * then throws ERR_INVALID_STATE as an uncaught exception.
 */
export function toCancelSafeWebStream(body: Readable): ReadableStream<Uint8Array> {
  let settled = false;
  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        // Pause first so attaching the data listener does not start the flow.
        body.pause();
        body.on("data", (chunk: Buffer) => {
          if (settled) return;
          // Copy so consumers never hold a view into Node's shared buffer pool.
          controller.enqueue(new Uint8Array(chunk));
          if ((controller.desiredSize ?? 0) <= 0) body.pause();
        });
        finished(body, (error) => {
          if (settled) return;
          settled = true;
          if (error) controller.error(error);
          else controller.close();
        });
      },
      pull() {
        body.resume();
      },
      cancel() {
        settled = true;
        body.destroy();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: body.readableHighWaterMark }),
  );
}

/** Validate once and return only addresses the connection is allowed to use. */
export async function resolvePinnedAddresses(
  url: string,
  signal?: AbortSignal,
  options: { allowLoopback?: boolean } = {},
): Promise<PinnedAddress[]> {
  const allowLoopback = options.allowLoopback !== false;
  const endpoint = new URL(url);
  const hostname = normalizeHostname(endpoint.hostname);
  const explicitlyAllowedInternal = (
    loadPolicies().runtime.network.allowedInternalHosts ?? []
  ).some((pattern) => domainMatches(hostname, pattern));
  if (usesEnvProxy(endpoint))
    throw new Error("Destination pinning is unavailable with environment proxies");
  if (!explicitlyAllowedInternal && isBlockedInternalHost(hostname, allowLoopback))
    throw new Error("Internal destination refused");
  const addresses: PinnedAddress[] = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await resolveAddresses(hostname, signal);
  signal?.throwIfAborted();
  if (
    !addresses.length ||
    (!explicitlyAllowedInternal &&
      addresses.some(({ address }) => isBlockedInternalHost(address, allowLoopback)))
  )
    throw new Error("Destination resolves to an internal or missing address");
  return addresses;
}
