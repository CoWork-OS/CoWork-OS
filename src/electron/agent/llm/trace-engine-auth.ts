import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { LLMSettings } from "./provider-factory";

// Adapted from Trace Engine's own kit (Apache-2.0):
// https://github.com/YourTraceApps/trace-engine/tree/main/kit
const APP_NAME = "CoWork OS";
const OPEN_URL = "traceengine://connect";
const DOWNLOAD_URL = "https://www.yourtraceapp.com/engine/";
const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
const START_TIMEOUT_MS = 20_000;
/** Trace Engine holds each token request open for up to 10 seconds while the person decides. */
const REQUEST_TIMEOUT_MS = 30_000;

const deviceCodeSchema = z.object({
  device_code: z.string().min(1),
  user_code: z.string().min(1).max(64),
  expires_in: z.number().positive(),
  interval: z.number().nonnegative().default(1),
});

const tokenSchema = z.object({
  access_token: z.string().min(1).max(512).regex(/^\S+$/),
  base_url: z.url().refine((url) => {
    const { protocol, hostname } = new URL(url);
    return protocol === "http:" && hostname === "127.0.0.1";
  }),
});

export interface TraceEngineConnection {
  baseUrl: string;
  apiKey: string;
}

interface PendingConnection {
  port: number;
  device: z.infer<typeof deviceCodeSchema>;
}

function stateDirectory(): string {
  if (process.platform === "darwin") {
    return path.join(homedir(), "Library", "Application Support", "TraceEngine");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || homedir(), "TraceEngine");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(homedir(), ".config"), "TraceEngine");
}

/** Trace Engine records its port here while it is running. */
async function readPort(): Promise<number | null> {
  try {
    const raw = await readFile(path.join(stateDirectory(), "gateway.json"), "utf8");
    const port = Number(JSON.parse(raw).port);
    return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
  } catch {
    return null;
  }
}

/** Asks Trace Engine on this computer for a key, once the person approves it there. */
export class TraceEngineAuth {
  private controller: AbortController | null = null;
  private pending: PendingConnection | null = null;

  constructor(private readonly openExternal: (url: string) => Promise<void>) {}

  /** Returns the code Trace Engine shows too, or null if cancelled. */
  async begin(): Promise<string | null> {
    // A second click replaces a request the person left unanswered.
    this.cancel();
    const controller = new AbortController();
    this.controller = controller;
    const { signal } = controller;
    try {
      const port = await this.findPort(signal);
      const { status, body } = await this.post(
        port,
        "/oauth/device_authorization",
        { client_name: APP_NAME },
        signal,
      );
      if (signal.aborted) return null;
      const device = deviceCodeSchema.safeParse(body);
      if (status !== 200 || !device.success) {
        throw new Error("Trace Engine did not accept the request.");
      }
      this.pending = { port, device: device.data };
      return device.data.user_code;
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
  }

  /** Resolves with the connection once approved, or null if cancelled. */
  async waitForApproval(): Promise<TraceEngineConnection | null> {
    const { pending, controller } = this;
    if (!pending || !controller) return null;
    const { signal } = controller;
    const deadline = Date.now() + pending.device.expires_in * 1000;
    let intervalMs = Math.max(1, pending.device.interval) * 1000;

    try {
      while (Date.now() < deadline) {
        const { status, body } = await this.post(
          pending.port,
          "/oauth/token",
          { grant_type: DEVICE_GRANT, device_code: pending.device.device_code },
          signal,
        );
        if (signal.aborted) return null;
        if (status === 200) {
          const token = tokenSchema.safeParse(body);
          if (!token.success) throw new Error("Trace Engine sent an invalid response.");
          return { baseUrl: token.data.base_url, apiKey: token.data.access_token };
        }
        if (body.error === "access_denied") {
          throw new Error("The request was denied in Trace Engine.");
        }
        if (body.error === "expired_token") break;
        if (body.error === "slow_down") intervalMs += 1000;
        else if (body.error !== "authorization_pending") {
          throw new Error("Could not connect to Trace Engine.");
        }
        await delay(intervalMs, undefined, { signal });
      }
      throw new Error("The request was not approved in time. Try again.");
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }

  cancel(): void {
    this.controller?.abort();
    this.controller = null;
    this.pending = null;
  }

  private async findPort(signal: AbortSignal): Promise<number> {
    const running = await readPort();
    if (running) return running;
    signal.throwIfAborted();
    const opened = await this.openExternal(OPEN_URL).then(
      () => true,
      () => false,
    );
    const deadline = Date.now() + (opened ? START_TIMEOUT_MS : 0);
    while (Date.now() < deadline) {
      await delay(500, undefined, { signal });
      const port = await readPort();
      if (port) return port;
    }
    throw new Error(
      `Trace Engine is not running. Install it from ${DOWNLOAD_URL}, open it, then try again.`,
    );
  }

  private async post(
    port: number,
    route: string,
    payload: Record<string, string>,
    signal: AbortSignal,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    let response: Response;
    try {
      response = await fetch(`http://127.0.0.1:${port}${route}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (error) {
      throw new Error("Could not reach Trace Engine. Check that it is running.", { cause: error });
    }
    const body: unknown = await response.json().catch(() => null);
    return {
      status: response.status,
      body: body && typeof body === "object" ? (body as Record<string, unknown>) : {},
    };
  }
}

/** Fills in the address and key. The provider in use stays the same until the person saves. */
export function applyTraceEngineConnection(
  settings: LLMSettings,
  connection: TraceEngineConnection,
): LLMSettings {
  const existing = settings.customProviders?.["trace-engine"];
  return {
    ...settings,
    customProviders: {
      ...settings.customProviders,
      "trace-engine": { ...existing, ...connection, model: existing?.model || "default" },
    },
  };
}
