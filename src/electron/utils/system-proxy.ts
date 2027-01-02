import { connect } from "net";
import { Agent, Dispatcher, EnvHttpProxyAgent, ProxyAgent } from "undici";
import { isLoopbackAddress } from "../security/address-classes";
import { createLogger } from "./logger";

const logger = createLogger("SystemProxy");

const PROBE_TIMEOUT_MS = 1_500;
const PROBE_KEPT_MS = 30_000;
/** Written as "every address", these reach this computer itself. */
const UNSPECIFIED = new Set(["0.0.0.0", "[::]"]);

/** Answers as Chromium does: "DIRECT", or a list such as "PROXY proxy.example:8080; DIRECT". */
export type ProxyResolver = (url: string) => Promise<string>;

/** The addresses to try in order, null for a direct connection. Kinds we can't speak are left out. */
export function parseProxyList(answer: string): Array<string | null> {
  const schemes: Record<string, string> = { PROXY: "http", HTTPS: "https", SOCKS5: "socks5" };
  const found: Array<string | null> = [];
  for (const entry of answer.split(";")) {
    const [kind = "", address] = entry.trim().split(/\s+/);
    const scheme = schemes[kind.toUpperCase()];
    if (kind.toUpperCase() === "DIRECT") found.push(null);
    else if (scheme && address) found.push(`${scheme}://${address}`);
  }
  return found;
}

function accepts(proxy: string): Promise<boolean> {
  const { hostname, port, protocol } = new URL(proxy);
  return new Promise((resolve) => {
    const socket = connect({
      host: hostname.replace(/^\[|\]$/g, ""),
      port: Number(port) || (protocol === "https:" ? 443 : protocol === "http:" ? 80 : 1080),
    });
    const end = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS, () => end(false));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });
}

/**
 * Sends each request the way the computer's own settings say, including a configuration script
 * and its exceptions. The answer is asked for each request, so a VPN or another network counts
 * at once. This computer itself is always reached directly.
 */
export class SystemProxyDispatcher extends Dispatcher {
  private readonly direct = new Agent();
  private readonly proxies = new Map<string, ProxyAgent>();
  private readonly probes = new Map<string, { at: number; ok: Promise<boolean> }>();

  constructor(private readonly resolveProxy: ProxyResolver) {
    super();
  }

  override dispatch(
    options: Dispatcher.DispatchOptions,
    handler: Dispatcher.DispatchHandler,
  ): boolean {
    const origin = new URL(String(options.origin));
    if (isLoopbackAddress(origin.hostname) || UNSPECIFIED.has(origin.hostname))
      return this.direct.dispatch(options, handler);
    void this.route(origin).then((dispatcher) => {
      try {
        dispatcher.dispatch(options, handler);
      } catch (error) {
        handler.onResponseError?.(null as never, error as Error);
      }
    });
    return true;
  }

  private async route(origin: URL): Promise<Dispatcher> {
    try {
      const choices = parseProxyList(await this.resolveProxy(origin.href));
      for (const [index, proxy] of choices.entries()) {
        if (proxy === null) return this.direct;
        // Only a list with something after it may skip a proxy that is down.
        if (index === choices.length - 1 || (await this.isUp(proxy))) return this.through(proxy);
      }
    } catch (error) {
      logger.warn("Could not read the system's proxy settings:", error);
    }
    return this.direct;
  }

  private isUp(proxy: string): Promise<boolean> {
    const known = this.probes.get(proxy);
    if (known && Date.now() - known.at < PROBE_KEPT_MS) return known.ok;
    const ok = accepts(proxy);
    this.probes.set(proxy, { at: Date.now(), ok });
    return ok;
  }

  private through(proxy: string): ProxyAgent {
    let agent = this.proxies.get(proxy);
    if (!agent) {
      agent = new ProxyAgent(proxy);
      this.proxies.set(proxy, agent);
      logger.info("Using the system's proxy for requests");
    }
    return agent;
  }

  override async close(): Promise<void> {
    await Promise.all([this.direct, ...this.proxies.values()].map((agent) => agent.close()));
  }

  override async destroy(): Promise<void> {
    await Promise.all([this.direct, ...this.proxies.values()].map((agent) => agent.destroy()));
  }
}

function hasProxyEnvironment(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy);
}

function electronProxyResolver(): ProxyResolver | null {
  if (!process.versions.electron) return null;
  try {
    // Loaded here because the daemon and the CLI run without Electron.
    // oxlint-disable-next-line typescript/no-require-imports
    const { app, session } = require("electron") as typeof import("electron");
    if (!app || !session) return null;
    return async (url) =>
      app.isReady() ? session.defaultSession.resolveProxy(url) : Promise.resolve("DIRECT");
  } catch {
    return null;
  }
}

/** Proxy variables win, as they are set for a reason. An app started from the Dock has none. */
export function createFetchDispatcher(
  env: NodeJS.ProcessEnv = process.env,
  resolver: ProxyResolver | null = electronProxyResolver(),
): Dispatcher {
  return resolver && !hasProxyEnvironment(env)
    ? new SystemProxyDispatcher(resolver)
    : new EnvHttpProxyAgent();
}
