/**
 * Memory for other agents IPC (memoryHost:*, docs/linked-memory-design.md §5): list, create and
 * revoke client tokens of the loopback memory endpoint. Payloads are zod-checked (strict: extra
 * fields are refused). A created token's secret is in the create response only; it is stored as
 * a sha256 hash and no response ever carries the hash. The endpoint runs while at least one
 * token exists and stops when the last one is revoked.
 */
import { ipcMain } from "electron";
import { z } from "zod";
import { IPC_CHANNELS } from "../../shared/types";
import {
  MEMORY_HOST_DEFAULT_PORT,
  MEMORY_HOST_STDIO_COMMAND,
  MEMORY_HOST_TOKEN_NAME_MAX,
  type MemoryHostCreateResult,
  type MemoryHostEndpointStatus,
  type MemoryHostListResult,
} from "../../shared/memory-host-types";
import type { MemoryHostTokenStore } from "../settings/memory-host-tokens";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

export const MemoryHostCreateRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(MEMORY_HOST_TOKEN_NAME_MAX),
    workspaceId: z.string().min(1).max(128).nullable().optional(),
    includeHistory: z.boolean().optional(),
  })
  .strict();

export const MemoryHostRevokeRequestSchema = z.object({ id: z.string().uuid() }).strict();

const NoArgsSchema = z.undefined();

/** The endpoint as the handlers see it: status plus start / stop. */
export interface MemoryHostEndpointControl {
  status(): MemoryHostEndpointStatus;
  /** Start when `wanted` (at least one token) and stopped, stop when not wanted. */
  sync(wanted: boolean): Promise<void>;
}

export interface MemoryHostIpcDeps {
  store: () => Pick<MemoryHostTokenStore, "list" | "create" | "revoke">;
  endpoint: MemoryHostEndpointControl;
  /** The workspace exists (a token is scoped to a real workspace or to none). */
  workspaceExists: (workspaceId: string) => Promise<boolean>;
  /** Context awareness lets browsing history be shared. */
  historyAvailable: () => boolean;
  checkRateLimit?: (channel: string) => void;
}

type Handler = (raw: unknown) => Promise<unknown>;

function defaultRateLimit(channel: string): void {
  if (!rateLimiter.check(channel)) {
    const resetSec = Math.ceil(rateLimiter.getResetTime(channel) / 1000);
    throw new Error(`Rate limit exceeded. Try again in ${resetSec} seconds.`);
  }
}

export function memoryHostEndpointUrl(port: number | null): string {
  return `http://127.0.0.1:${port ?? MEMORY_HOST_DEFAULT_PORT}/mcp`;
}

/** The handlers by channel, independent of Electron (tests call them directly). */
export function createMemoryHostIpcHandlers(deps: MemoryHostIpcDeps): Record<string, Handler> {
  const limit = deps.checkRateLimit ?? defaultRateLimit;

  return {
    [IPC_CHANNELS.MEMORY_HOST_LIST]: async (raw): Promise<MemoryHostListResult> => {
      limit(IPC_CHANNELS.MEMORY_HOST_LIST);
      validateInput(NoArgsSchema, raw, "memory host list");
      return {
        tokens: deps.store().list(),
        endpoint: deps.endpoint.status(),
        stdioCommand: MEMORY_HOST_STDIO_COMMAND,
        historyAvailable: deps.historyAvailable(),
      };
    },

    [IPC_CHANNELS.MEMORY_HOST_CREATE_TOKEN]: async (raw): Promise<MemoryHostCreateResult> => {
      limit(IPC_CHANNELS.MEMORY_HOST_CREATE_TOKEN);
      const request = validateInput(MemoryHostCreateRequestSchema, raw, "memory token");
      const workspaceId = request.workspaceId ?? null;
      if (workspaceId && !(await deps.workspaceExists(workspaceId))) {
        throw new Error("That workspace no longer exists.");
      }
      const created = deps.store().create({
        name: request.name,
        workspaceId,
        includeHistory: request.includeHistory === true,
      });
      await deps.endpoint.sync(true);
      return { token: created.token, secret: created.secret, endpoint: deps.endpoint.status() };
    },

    [IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN]: async (raw): Promise<{ success: boolean }> => {
      limit(IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN);
      const request = validateInput(MemoryHostRevokeRequestSchema, raw, "memory token");
      const removed = deps.store().revoke(request.id);
      await deps.endpoint.sync(deps.store().list().length > 0);
      return { success: removed };
    },
  };
}

export function setupMemoryHostHandlers(deps: MemoryHostIpcDeps): void {
  rateLimiter.configure(IPC_CHANNELS.MEMORY_HOST_LIST, RATE_LIMIT_CONFIGS.standard);
  rateLimiter.configure(IPC_CHANNELS.MEMORY_HOST_CREATE_TOKEN, RATE_LIMIT_CONFIGS.limited);
  rateLimiter.configure(IPC_CHANNELS.MEMORY_HOST_REVOKE_TOKEN, RATE_LIMIT_CONFIGS.limited);
  const handlers = createMemoryHostIpcHandlers(deps);
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, (_event, raw) => handler(raw));
  }
  // Start the endpoint when tokens already exist (a failure is shown in Settings, not thrown).
  void (async () => {
    try {
      await deps.endpoint.sync(deps.store().list().length > 0);
    } catch {
      // The status shows why; the app starts regardless.
    }
  })();
}
