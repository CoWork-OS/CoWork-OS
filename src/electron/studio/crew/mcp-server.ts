/**
 * The Studio tools for agents that are programs of their own: one MCP server for all of them, on
 * 127.0.0.1 only and with a port chosen by the system. It starts with the first agent that needs
 * it. Every seat has its own random token, and the token alone says which agent is calling.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { createLogger } from "../../utils/logger";
import { readBearerToken } from "../../utils/webhook-auth";
import type { CrewPort, StudioToolResult } from "../contracts";
import type { StudioProjectKind } from "../../../shared/studio";
import { isStudioToolName, STUDIO_READ_TOOLS, studioToolsFor } from "../tools";
import type { StudioMcpAccess } from "./bridge";

const logger = createLogger("StudioMcp");

/** The longest message or command, written as JSON, fits many times. */
const MAX_BODY_BYTES = 512 * 1024;
const MAX_OPEN_REQUESTS = 128;
/** One agent that opens many calls must not keep the others out. */
const MAX_OPEN_PER_SEAT = 16;
const RATE_LIMIT = { max: 120, windowMs: 60_000 };
const KEEPALIVE_MS = 10_000;
/**
 * Many programs give up on a tool after a minute, whatever arrives meanwhile. A message that came
 * after that would be handed to nobody, so a wait ends before and the agent may wait again.
 */
const WAIT_SECONDS = 50;
/** For the headers and the body of a request; an answer may take as long as it needs. */
const RECEIVE_MS = 15_000;

/** Environment of the shim: where to send, and as whom. */
export const SHIM_URL_ENV = "COWORK_STUDIO_MCP_URL";
export const SHIM_TOKEN_ENV = "COWORK_STUDIO_MCP_TOKEN";

/** What a server offers when it is not the Studio's: another catalog under another name. */
export interface McpCatalog {
  name: string;
  /** Starts the name each agent's connection gets. */
  prefix: string;
  tools(seatId: string): ReadonlyArray<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    readOnly: boolean;
  }>;
  call(input: {
    seatId: string;
    tool: string;
    input: unknown;
    signal: AbortSignal;
  }): Promise<StudioToolResult>;
  turnOver: string;
  notAllowed: string;
}

export interface StudioMcpDeps {
  call: CrewPort["call"];
  /** Offers this instead of the Studio's tools. */
  catalog?: McpCatalog;
  now?: () => number;
  keepaliveMs?: number;
  rateLimit?: { max: number; windowMs: number };
  /** The program that runs the shim, and the shim itself; tests use their own. */
  execPath?: string;
  shimPath?: string;
}

interface Access {
  kind: StudioProjectKind;
  name: string;
  token: string;
  digest: Buffer;
  recent: number[];
  open: number;
  /** Calls that run, by the id the program gave them, so that it can take one back. */
  calls: Map<string, AbortController>;
  /** The turns that run now, each with the check of its session. */
  turns: Set<() => void>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);
const digestOf = (token: string) => createHash("sha256").update(token).digest();

const toolList = (kind: StudioProjectKind) =>
  studioToolsFor(kind).map((tool) => ({
    name: tool.name,
    ...(tool.name === "studio_wait"
      ? {
          description: `Waits until a message for you arrives, up to ${WAIT_SECONDS} seconds, and returns it. Use it only when you cannot go on without an answer. You may call it again.`,
          inputSchema: {
            ...tool.inputSchema,
            properties: {
              seconds: {
                type: "integer",
                minimum: 5,
                maximum: WAIT_SECONDS,
                description: "How long to wait.",
              },
            },
          },
        }
      : { description: tool.description, inputSchema: tool.inputSchema }),
    annotations: { readOnlyHint: STUDIO_READ_TOOLS.includes(tool.name), openWorldHint: false },
  }));

/** What is no number of seconds goes on as it is, and the tool answers what is wrong with it. */
function shortWait(input: unknown): unknown {
  if (!isRecord(input) || !(Number(input.seconds) > WAIT_SECONDS)) return input;
  return { ...input, seconds: WAIT_SECONDS };
}

/** Reads to the end also when it is too long, because a cut connection would hide the answer. */
async function readBody(request: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) chunks.length = 0;
    else chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? null : Buffer.concat(chunks).toString("utf8");
}

export class StudioMcpServer {
  private readonly seats = new Map<string, Access>();
  private server: http.Server | null = null;
  private starting: Promise<number> | null = null;
  private port = 0;
  private open = 0;
  private closed = false;

  constructor(private readonly deps: StudioMcpDeps) {}

  /** The same for a seat as long as CoWork runs, so a session that goes on keeps its access. */
  async accessFor(seatId: string, kind: StudioProjectKind = "film"): Promise<StudioMcpAccess> {
    const port = await this.listen();
    let access = this.seats.get(seatId);
    if (!access) {
      const token = randomBytes(32).toString("hex");
      access = {
        kind,
        name: `${this.deps.catalog?.prefix ?? "studio"}_${randomBytes(4).toString("hex")}`,
        token,
        digest: digestOf(token),
        recent: [],
        open: 0,
        calls: new Map(),
        turns: new Set(),
      };
      this.seats.set(seatId, access);
    }
    const url = `http://127.0.0.1:${port}/mcp`;
    return {
      name: access.name,
      ...(access.kind !== "film" ? { kind: access.kind } : {}),
      http: { url, token: access.token },
      stdio: {
        command: this.deps.execPath ?? process.execPath,
        // Electron reads scripts inside app.asar also when it runs as plain Node.
        args: [this.deps.shimPath ?? path.join(__dirname, "mcp-stdio-shim.js")],
        env: {
          ELECTRON_RUN_AS_NODE: "1",
          [SHIM_URL_ENV]: url,
          [SHIM_TOKEN_ENV]: access.token,
        },
      },
    };
  }

  /**
   * Calls are answered only between this and the returned function. The program keeps its token
   * after a turn, and so does everything it left running.
   */
  openTurn(seatId: string, check: () => void): () => void {
    const access = this.seats.get(seatId);
    if (!access) return () => undefined;
    // One of its own, so that two turns with the same check are still two.
    const turn = () => check();
    access.turns.add(turn);
    return () => {
      if (access.turns.delete(turn) && access.turns.size === 0) {
        for (const call of access.calls.values()) call.abort();
      }
    };
  }

  /** The token stops working, and calls that still run are ended. */
  revoke(seatId: string): void {
    const access = this.seats.get(seatId);
    if (!access) return;
    this.seats.delete(seatId);
    access.turns.clear();
    for (const call of access.calls.values()) call.abort();
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.starting?.catch(() => undefined);
    for (const seatId of this.seats.keys()) this.revoke(seatId);
    const server = this.server;
    this.server = null;
    if (!server) return;
    // `close` waits for open connections, so they are cut: an agent that waits must not hold up
    // quitting.
    const ended = new Promise<void>((resolve) => server.close(() => resolve()));
    server.closeAllConnections();
    await ended;
  }

  private listen(): Promise<number> {
    if (this.closed) return Promise.reject(new Error("CoWork OS is closing."));
    this.starting ??= this.startServer().catch((error: unknown) => {
      // The next agent tries again.
      this.starting = null;
      throw error;
    });
    return this.starting;
  }

  private async startServer(): Promise<number> {
    const server = http.createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        logger.warn("A request failed:", error instanceof Error ? error.message : String(error));
        response.destroy();
      });
    });
    server.headersTimeout = RECEIVE_MS;
    server.requestTimeout = RECEIVE_MS;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    this.server = server;
    this.port = (server.address() as AddressInfo).port;
    logger.info(`The ${this.deps.catalog?.name ?? "Studio"} tools are ready for programs here.`);
    return this.port;
  }

  /** Compares with every token, so the time taken says nothing about any of them. */
  private seatOf(header: string | undefined): { seatId: string; access: Access } | null {
    const received = digestOf(readBearerToken(header) ?? "");
    let found: { seatId: string; access: Access } | null = null;
    for (const [seatId, access] of this.seats) {
      if (timingSafeEqual(received, access.digest)) found = { seatId, access };
    }
    return found;
  }

  private withinRate(access: Access): boolean {
    const { max, windowMs } = this.deps.rateLimit ?? RATE_LIMIT;
    const now = (this.deps.now ?? Date.now)();
    access.recent = access.recent.filter((at) => now - at < windowMs);
    if (access.recent.length >= max) return false;
    access.recent.push(now);
    return true;
  }

  private async handle(
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const refuse = (status: number, headers: http.OutgoingHttpHeaders = {}) => {
      response.writeHead(status, { ...headers, connection: "close" }).end();
      request.resume();
    };
    // The token comes first, so nothing else about the server can be learned without one.
    const caller = this.seatOf(request.headers.authorization);
    if (!caller) return refuse(401);
    // A web page that points its own name at 127.0.0.1 sends that name as Host, and an Origin.
    if (request.headers.host !== `127.0.0.1:${this.port}` || request.headers.origin) {
      return refuse(403);
    }
    if (request.url !== "/mcp") return refuse(404);
    // GET would open a stream for messages from the server, and there are none.
    if (request.method !== "POST") return refuse(405, { allow: "POST" });
    const { seatId, access } = caller;
    if (!this.withinRate(access)) {
      const { windowMs } = this.deps.rateLimit ?? RATE_LIMIT;
      return refuse(429, { "retry-after": String(Math.ceil(windowMs / 1000)) });
    }
    if (this.open >= MAX_OPEN_REQUESTS || access.open >= MAX_OPEN_PER_SEAT) return refuse(503);

    this.open += 1;
    access.open += 1;
    try {
      const body = await readBody(request);
      if (body === null) return refuse(413);
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        return refuse(400);
      }
      if (!isRecord(message)) return refuse(400);
      // Notifications have no id and get no answer; answers to questions we never ask neither.
      if (message.id === undefined || typeof message.method !== "string") {
        if (message.method === "notifications/cancelled" && isRecord(message.params)) {
          access.calls.get(JSON.stringify(message.params.requestId))?.abort();
        }
        response.writeHead(202).end();
        return;
      }
      if (message.method === "tools/call") {
        await this.answerCall(seatId, access, message, request, response);
        return;
      }
      const answer = this.answer(message.method, message.params, seatId, access.kind);
      response
        .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
        .end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...answer }));
    } finally {
      this.open -= 1;
      access.open -= 1;
    }
  }

  private answer(
    method: string,
    params: unknown,
    seatId: string,
    kind: StudioProjectKind,
  ): { result: unknown } | { error: { code: number; message: string } } {
    switch (method) {
      case "initialize": {
        const requested = isRecord(params) ? params.protocolVersion : undefined;
        return {
          result: {
            protocolVersion: typeof requested === "string" ? requested : "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: this.deps.catalog?.name ?? "studio", version: "1" },
          },
        };
      }
      case "tools/list":
        return {
          result: {
            tools:
              this.deps.catalog?.tools(seatId).map(({ readOnly, ...tool }) => ({
                ...tool,
                annotations: { readOnlyHint: readOnly, openWorldHint: !readOnly },
              })) ?? toolList(kind),
          },
        };
      case "ping":
        return { result: {} };
      default:
        return { error: { code: -32601, message: "Method not found" } };
    }
  }

  private async answerCall(
    seatId: string,
    access: Access,
    message: Record<string, unknown>,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const params = isRecord(message.params) ? message.params : {};
    const id = JSON.stringify(message.id);
    const abort = new AbortController();
    access.calls.set(id, abort);
    // A program that is gone cannot take messages any more, so a wait must end with it.
    const onClose = () => {
      if (!response.writableFinished) abort.abort();
    };
    response.on("close", onClose);

    const streams = (request.headers.accept ?? "text/event-stream").includes("text/event-stream");
    let keepalive: NodeJS.Timeout | undefined;
    if (streams) {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      response.write(": working\n\n");
      const progressToken = isRecord(params._meta) ? params._meta.progressToken : undefined;
      let progress = 0;
      keepalive = setInterval(() => {
        // Programs that asked for progress give a call more time whenever some arrives.
        response.write(
          progressToken === undefined
            ? ": working\n\n"
            : `event: message\ndata: ${JSON.stringify({
                jsonrpc: "2.0",
                method: "notifications/progress",
                params: { progressToken, progress: ++progress },
              })}\n\n`,
        );
      }, this.deps.keepaliveMs ?? KEEPALIVE_MS);
    }
    try {
      const result = await this.run(seatId, access, params, abort.signal);
      if (response.destroyed) return;
      const payload = JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: result.text }], isError: !result.ok },
      });
      if (streams) response.end(`event: message\ndata: ${payload}\n\n`);
      else {
        response
          .writeHead(200, { "content-type": "application/json", "cache-control": "no-store" })
          .end(payload);
      }
    } finally {
      clearInterval(keepalive);
      if (access.calls.get(id) === abort) access.calls.delete(id);
    }
  }

  private async run(
    seatId: string,
    access: Access,
    params: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<StudioToolResult> {
    const { name } = params;
    const { catalog } = this.deps;
    if (
      typeof name !== "string" ||
      !(catalog?.tools(seatId) ?? studioToolsFor(access.kind)).some((tool) => tool.name === name)
    ) {
      return { ok: false, text: `${catalog?.name ?? "The Studio"} has no tool with this name.` };
    }
    if (access.turns.size === 0) {
      return {
        ok: false,
        text:
          catalog?.turnOver ?? "Your turn is over. The Studio's tools work again in the next one.",
      };
    }
    try {
      for (const check of access.turns) check();
    } catch {
      return {
        ok: false,
        text:
          catalog?.notAllowed ??
          "This session may not use the Studio's tools any more: it was stopped, or it no longer has Full access. End your turn.",
      };
    }
    if (catalog) {
      try {
        return await catalog.call({ seatId, tool: name, input: params.arguments, signal });
      } catch (error) {
        logger.warn(`${name} failed:`, error instanceof Error ? error.message : String(error));
        return { ok: false, text: `${name} did not work. Go on without it.` };
      }
    }
    if (!isStudioToolName(name)) return { ok: false, text: "The Studio has no such tool." };
    const input = name === "studio_wait" ? shortWait(params.arguments) : params.arguments;
    try {
      return await this.deps.call({ seatId, tool: name, input, signal });
    } catch (error) {
      logger.warn(`${name} failed:`, error instanceof Error ? error.message : String(error));
      return { ok: false, text: `${name} did not work. Try again.` };
    }
  }
}
