/**
 * The loopback MCP server Claude Code asks for permission. It lives for one turn, listens on
 * 127.0.0.1 only, and answers only requests that carry that turn's random token. In auto mode
 * it also answers the hook that Claude Code calls before each action. It offers the Studio tools in a
 * turn of a film's crew, and the person's connectors and skills where they turned that on.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import type { PermissionDecision } from "./permission";
import type { SharedTurnTools } from "../shared-tools/turn-tools";
import type { StudioTurnTools } from "./studio-tools";

export const APPROVAL_SERVER_NAME = "cowork";
export const APPROVAL_TOOL_NAME = "approve";
/** A whole file can arrive as the content of one Write request. */
const MAX_BODY_BYTES = 16 * 1024 * 1024;
const MAX_OPEN_REQUESTS = 32;
/** A person can take a long time to answer; a silent connection would be dropped. */
const KEEPALIVE_MS = 10_000;

export interface ApprovalServer {
  url: string;
  hookUrl: string;
  token: string;
  close: () => Promise<void>;
}

export type DecideRequest = (request: {
  tool: string;
  input: Record<string, unknown>;
  toolUseId?: string;
}) => Promise<PermissionDecision>;

/** What Claude Code reports before it acts. */
export interface HookEvent {
  event: string;
  permissionMode: string;
  tool: string;
  input: Record<string, unknown>;
  toolUseId?: string;
}

/** "ask" sends the action to the permission request instead; null has no objection. */
export type HookAnswer =
  | { decision: "deny" | "ask"; reason: string }
  | { decision: null; updatedInput?: Record<string, unknown> };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

function tokenMatches(header: string | undefined, token: string): boolean {
  const expected = Buffer.from(`Bearer ${token}`);
  const received = Buffer.from(header ?? "");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

async function readBody(request: http.IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function startApprovalServer(
  decide: DecideRequest,
  options: {
    keepaliveMs?: number;
    /** Without it the hook address does not exist. */
    onHook?: (event: HookEvent) => Promise<HookAnswer>;
    /** Without these two the only tool is the one that asks for permission. */
    studio?: StudioTurnTools;
    shared?: SharedTurnTools;
  } = {},
): Promise<ApprovalServer> {
  const token = randomBytes(32).toString("hex");
  let port = 0;
  let open = 0;

  const answerCall = async (params: unknown): Promise<PermissionDecision> => {
    const args = isRecord(params) && isRecord(params.arguments) ? params.arguments : null;
    if (
      !args ||
      (params as Record<string, unknown>).name !== APPROVAL_TOOL_NAME ||
      typeof args.tool_name !== "string" ||
      !isRecord(args.input)
    ) {
      return { behavior: "deny", message: "CoWork OS could not read this request." };
    }
    try {
      return await decide({
        tool: args.tool_name,
        input: args.input,
        ...(typeof args.tool_use_id === "string" ? { toolUseId: args.tool_use_id } : {}),
      });
    } catch {
      return { behavior: "deny", message: "CoWork OS could not get a decision for this." };
    }
  };

  /** The answer to a call of a tool offered beside the permission tool, or null for that one. */
  const answerOffered = async (
    params: unknown,
    signal: AbortSignal,
  ): Promise<Record<string, unknown> | null> => {
    const name = isRecord(params) ? params.name : undefined;
    const input = isRecord(params) && isRecord(params.arguments) ? params.arguments : {};
    const { studio, shared } = options;
    const crewTool = studio?.tools.find((offered) => offered.name === name);
    const sharedTool = shared?.tools.find((offered) => offered.name === name);
    const running =
      studio && crewTool
        ? studio
            .call(crewTool.name, input, signal)
            .catch(() => ({ ok: false, text: "The Studio could not do this. Try again later." }))
        : shared && sharedTool
          ? shared
              .call(sharedTool.name, input, signal)
              .catch(() => ({ ok: false, text: "CoWork OS could not do this. Go on without it." }))
          : null;
    if (!running) return null;
    const { ok, text } = await running;
    return { content: [{ type: "text", text }], ...(ok ? {} : { isError: true }) };
  };

  const answerHook = async (
    onHook: NonNullable<typeof options.onHook>,
    message: Record<string, unknown>,
  ): Promise<Record<string, unknown>> => {
    const event = typeof message.hook_event_name === "string" ? message.hook_event_name : "";
    const answer = await onHook({
      event,
      permissionMode: typeof message.permission_mode === "string" ? message.permission_mode : "",
      tool: typeof message.tool_name === "string" ? message.tool_name : "",
      input: isRecord(message.tool_input) ? message.tool_input : {},
      ...(typeof message.tool_use_id === "string" ? { toolUseId: message.tool_use_id } : {}),
    }).catch((): HookAnswer => ({
      decision: "deny",
      reason: "CoWork OS could not check this, so it was not allowed.",
    }));
    if (event !== "PreToolUse") return {};
    if (answer.decision) {
      return {
        hookSpecificOutput: {
          hookEventName: event,
          permissionDecision: answer.decision,
          permissionDecisionReason: answer.reason,
        },
      };
    }
    return answer.updatedInput
      ? { hookSpecificOutput: { hookEventName: event, updatedInput: answer.updatedInput } }
      : {};
  };

  const handle = async (request: http.IncomingMessage, response: http.ServerResponse) => {
    const refuse = (status: number) => {
      response.writeHead(status, { connection: "close" }).end();
      request.destroy();
    };
    // The token is checked first, so nothing else about the server can be probed without it.
    if (!tokenMatches(request.headers.authorization, token)) return refuse(401);
    // A web page that resolves its own name to 127.0.0.1 sends its own Host.
    if (request.headers.host !== `127.0.0.1:${port}` || request.headers.origin) return refuse(403);
    const onHook = request.url === "/hook" ? options.onHook : undefined;
    if (request.url !== "/mcp" && !onHook) return refuse(404);
    if (request.method !== "POST") return refuse(405);
    if (open >= MAX_OPEN_REQUESTS) return refuse(503);

    open += 1;
    try {
      const body = await readBody(request);
      if (body === null) return refuse(413);
      let message: unknown;
      try {
        message = JSON.parse(body);
      } catch {
        return refuse(400);
      }
      if (onHook && isRecord(message)) {
        const answer = JSON.stringify(await answerHook(onHook, message));
        response.writeHead(200, { "content-type": "application/json" }).end(answer);
        return;
      }
      if (!isRecord(message) || typeof message.method !== "string") return refuse(400);
      // A notification has no id and gets no answer.
      if (message.id === undefined) {
        response.writeHead(202).end();
        return;
      }
      const reply = (result: unknown) => JSON.stringify({ jsonrpc: "2.0", id: message.id, result });

      if (message.method === "tools/call") {
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-store",
        });
        response.write(": waiting\n\n");
        const keepalive = setInterval(
          () => response.write(": waiting\n\n"),
          options.keepaliveMs ?? KEEPALIVE_MS,
        );
        // A wait for one of these ends when the turn does or when Claude Code gives up on it.
        const gone = new AbortController();
        const onGone = () => gone.abort();
        response.once("close", onGone);
        try {
          let result = await answerOffered(message.params, gone.signal);
          if (!result) {
            const decision = await answerCall(message.params);
            result = { content: [{ type: "text", text: JSON.stringify(decision) }] };
          }
          response.end(`event: message\ndata: ${reply(result)}\n\n`);
        } finally {
          clearInterval(keepalive);
          response.off("close", onGone);
        }
        return;
      }

      const send = (payload: string) =>
        response.writeHead(200, { "content-type": "application/json" }).end(payload);
      if (message.method === "initialize") {
        const requested = isRecord(message.params) ? message.params.protocolVersion : undefined;
        send(
          reply({
            protocolVersion: typeof requested === "string" ? requested : "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: APPROVAL_SERVER_NAME, version: "1" },
          }),
        );
      } else if (message.method === "tools/list") {
        send(
          reply({
            tools: [
              {
                name: APPROVAL_TOOL_NAME,
                description: "Ask the user of CoWork OS for permission.",
                inputSchema: {
                  type: "object",
                  properties: {
                    tool_name: { type: "string" },
                    input: { type: "object" },
                    tool_use_id: { type: "string" },
                  },
                  required: ["tool_name", "input"],
                },
              },
              ...[...(options.studio?.tools ?? []), ...(options.shared?.tools ?? [])].map(
                ({ name, description, inputSchema }) => ({
                  name,
                  description,
                  inputSchema,
                }),
              ),
            ],
          }),
        );
      } else if (message.method === "ping") {
        send(reply({}));
      } else {
        send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            error: { code: -32601, message: "Method not found" },
          }),
        );
      }
    } finally {
      open -= 1;
    }
  };

  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => response.destroy());
  });
  // A held permission request can stay open far longer than the defaults allow.
  server.requestTimeout = 0;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  port = (server.address() as AddressInfo).port;

  return {
    url: `http://127.0.0.1:${port}/mcp`,
    hookUrl: `http://127.0.0.1:${port}/hook`,
    token,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
