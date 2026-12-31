/**
 * JSON-RPC handling of the outbound memory server (docs/linked-memory-design.md §5), shared by
 * the stdio transport (`cowork mcp serve --memory`) and the loopback HTTP endpoint. It speaks
 * only initialize, ping, tools/list, tools/call, resources/list and resources/read; there is no
 * method that writes.
 */
import type { Readable, Writable } from "node:stream";
import { MCP_ERROR_CODES, MCP_METHODS, type JSONRPCResponse } from "../types";
import type { MemoryHostProvider } from "./MemoryHostProvider";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
/** Largest JSON-RPC message accepted (a search request is a few hundred bytes). */
export const MEMORY_HOST_MAX_MESSAGE_BYTES = 256 * 1024;

export const MEMORY_HOST_SERVER_INFO = { name: "CoWork-OS Memory", version: "1.0.0" };

export type MemoryHostRpcProvider = Pick<
  MemoryHostProvider,
  "getTools" | "executeTool" | "getResources" | "readResource"
>;

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

function result(id: string | number, value: unknown): JSONRPCResponse {
  return { jsonrpc: "2.0", id, result: value };
}

function failure(id: string | number | null, code: number, message: string): JSONRPCResponse {
  return { jsonrpc: "2.0", id: id ?? 0, error: { code, message } };
}

/** One client connection's protocol state. HTTP is stateless and counts as initialized. */
export class MemoryHostSession {
  private initialized: boolean;

  constructor(
    private readonly provider: MemoryHostRpcProvider,
    options: { stateless?: boolean } = {},
  ) {
    this.initialized = options.stateless === true;
  }

  /** Handle one parsed message; null for notifications. */
  async handle(message: unknown): Promise<JSONRPCResponse | null> {
    if (!message || typeof message !== "object" || Array.isArray(message)) {
      return failure(null, MCP_ERROR_CODES.INVALID_REQUEST, "Invalid request");
    }
    const { id, method, params } = message as {
      id?: string | number | null;
      method?: unknown;
      params?: Record<string, unknown>;
    };
    if (typeof method !== "string") {
      return failure(id ?? null, MCP_ERROR_CODES.INVALID_REQUEST, "Invalid request");
    }
    if (id === undefined || id === null) {
      if (method === MCP_METHODS.INITIALIZED) this.initialized = true;
      return null;
    }
    try {
      return result(id, await this.dispatch(method, params ?? {}));
    } catch (error) {
      if (error instanceof RpcError) return failure(id, error.code, error.message);
      return failure(
        id,
        MCP_ERROR_CODES.INTERNAL_ERROR,
        error instanceof Error ? error.message : "Internal error",
      );
    }
  }

  private requireInitialized(): void {
    if (!this.initialized) {
      throw new RpcError(MCP_ERROR_CODES.SERVER_NOT_INITIALIZED, "Server not initialized");
    }
  }

  private async dispatch(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case MCP_METHODS.INITIALIZE: {
        const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
        // Requests may follow at once; some clients send `initialized` late or not at all.
        this.initialized = true;
        return {
          protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
            ? requested
            : SUPPORTED_PROTOCOL_VERSIONS[0],
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: MEMORY_HOST_SERVER_INFO,
          instructions:
            "Read-only access to the owner's CoWork OS memory. Search with memory_search, then " +
            "memory_read a ref for its full text. Nothing can be written through this server.",
        };
      }
      case "ping":
        return {};
      case MCP_METHODS.TOOLS_LIST:
        this.requireInitialized();
        return { tools: this.provider.getTools() };
      case MCP_METHODS.TOOLS_CALL: {
        this.requireInitialized();
        const name = typeof params.name === "string" ? params.name : "";
        if (!name) throw new RpcError(MCP_ERROR_CODES.INVALID_PARAMS, "Tool name is required");
        const args =
          params.arguments &&
          typeof params.arguments === "object" &&
          !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        if (!this.provider.getTools().some((tool) => tool.name === name)) {
          throw new RpcError(MCP_ERROR_CODES.INVALID_PARAMS, `Unknown tool: ${name}`);
        }
        try {
          const value = await this.provider.executeTool(name, args);
          return {
            content: [{ type: "text", text: JSON.stringify(value, null, 2) }],
            structuredContent: value,
          };
        } catch (error) {
          return {
            content: [
              { type: "text", text: `Error: ${error instanceof Error ? error.message : "failed"}` },
            ],
            isError: true,
          };
        }
      }
      case MCP_METHODS.RESOURCES_LIST:
        this.requireInitialized();
        return { resources: this.provider.getResources() };
      case MCP_METHODS.RESOURCES_READ: {
        this.requireInitialized();
        const uri = typeof params.uri === "string" ? params.uri : "";
        if (!uri) throw new RpcError(MCP_ERROR_CODES.INVALID_PARAMS, "Resource uri is required");
        return this.provider.readResource(uri);
      }
      default:
        throw new RpcError(MCP_ERROR_CODES.METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  }
}

/**
 * Serve a session over newline-delimited JSON (MCP stdio). Resolves when input ends. `write`
 * must reach the real stdout: everything else the process prints goes to stderr.
 */
export function serveMemoryHostStdio(
  session: MemoryHostSession,
  input: Readable,
  write: (line: string) => void,
): Promise<void> {
  return new Promise((resolve) => {
    let buffer = "";
    // After an oversized line is dropped, the rest of it (up to the next newline) is skipped.
    let discarding = false;
    let queue = Promise.resolve();
    // Queued like every reply, so answers keep the order of the lines they answer.
    const tooLarge = () => {
      queue = queue.then(() =>
        write(
          `${JSON.stringify(failure(null, MCP_ERROR_CODES.INVALID_REQUEST, "Message too large"))}\n`,
        ),
      );
    };
    const handleLine = (line: string) => {
      if (Buffer.byteLength(line, "utf8") > MEMORY_HOST_MAX_MESSAGE_BYTES) {
        tooLarge();
        return;
      }
      const trimmed = line.trim();
      if (!trimmed) return;
      queue = queue.then(async () => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          write(`${JSON.stringify(failure(null, MCP_ERROR_CODES.PARSE_ERROR, "Parse error"))}\n`);
          return;
        }
        const response = await session.handle(parsed);
        if (response) write(`${JSON.stringify(response)}\n`);
      });
    };
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => {
      buffer += chunk;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (discarding) discarding = false;
        else handleLine(line);
        newline = buffer.indexOf("\n");
      }
      // The unfinished line is capped too, so a sender cannot grow the buffer without end.
      if (Buffer.byteLength(buffer, "utf8") > MEMORY_HOST_MAX_MESSAGE_BYTES) {
        buffer = "";
        if (!discarding) tooLarge();
        discarding = true;
      }
    });
    const finish = () => {
      if (buffer && !discarding) handleLine(buffer);
      buffer = "";
      discarding = false;
      void queue.then(() => resolve());
    };
    input.on("end", finish);
    input.on("close", finish);
  });
}

/** Writable adapter used by tests and the CLI. */
export function lineWriter(stream: Pick<Writable, "write">): (line: string) => void {
  return (line) => {
    stream.write(line);
  };
}
