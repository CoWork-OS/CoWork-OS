/**
 * Outbound memory (docs/linked-memory-design.md §5): read-only CoWork memory for coding agents
 * and other MCP clients, over `cowork mcp serve --memory` (stdio) or a loopback HTTP endpoint
 * with one bearer token per client. Types both the main process and the renderer use.
 */

/** The stdio command shown in Settings > Memory. */
export const MEMORY_HOST_STDIO_COMMAND = "cowork mcp serve --memory";

/** Loopback port of the memory endpoint (`http://127.0.0.1:<port>/mcp`). */
export const MEMORY_HOST_DEFAULT_PORT = 7313;

export const MEMORY_HOST_TOKEN_NAME_MAX = 60;
export const MEMORY_HOST_MAX_TOKENS = 20;

/** A client token as Settings lists it: never the token or its hash. */
export interface MemoryHostTokenView {
  id: string;
  name: string;
  /** Workspace whose memory the client may read besides global memory; null = global only. */
  workspaceId: string | null;
  /** The client may call `history_search` (only while Context awareness is on). */
  includeHistory: boolean;
  createdAt: number;
  lastUsedAt: number | null;
}

export interface MemoryHostEndpointStatus {
  /** `http://127.0.0.1:<port>/mcp`. */
  url: string;
  running: boolean;
  /** Why the endpoint is not listening (port in use, ...). */
  error?: string;
}

export interface MemoryHostListResult {
  tokens: MemoryHostTokenView[];
  endpoint: MemoryHostEndpointStatus;
  stdioCommand: string;
  /** Context awareness is on, so a client that opted in can search browsing history. */
  historyAvailable: boolean;
}

export interface MemoryHostCreateRequest {
  name: string;
  workspaceId?: string | null;
  includeHistory?: boolean;
}

export interface MemoryHostCreateResult {
  token: MemoryHostTokenView;
  /** The bearer token, shown once. It is stored only as a hash. */
  secret: string;
  endpoint: MemoryHostEndpointStatus;
}

export interface MemoryHostRevokeRequest {
  id: string;
}
