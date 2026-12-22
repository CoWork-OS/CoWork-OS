/**
 * The desktop app's memory endpoint (docs/linked-memory-design.md §5): one MemoryHostHttpServer
 * on 127.0.0.1, its token store and a provider per token, running while tokens exist.
 */
import type Database from "better-sqlite3";
import { MEMORY_HOST_DEFAULT_PORT } from "../../../shared/memory-host-types";
import type { MemoryHostTokenStore } from "../../settings/memory-host-tokens";
import { createOutboundMemoryProvider } from "../../memory/outbound-memory";
import type { MemoryHostEndpointControl } from "../../ipc/memory-host-handlers";
import { memoryHostEndpointUrl } from "../../ipc/memory-host-handlers";
import { MemoryHostHttpServer } from "./MemoryHostHttpServer";

/** The running app's endpoint, for shutdownMemoryHostEndpoint. */
let active: { shutdown(): Promise<void> } | null = null;

/** Quit step: stop listening before the database closes. Nothing starts it again. */
export async function shutdownMemoryHostEndpoint(): Promise<void> {
  await active?.shutdown();
  active = null;
}

export function createMemoryHostEndpoint(options: {
  db: () => Database.Database;
  store: () => MemoryHostTokenStore;
  port?: number;
}): MemoryHostEndpointControl & { server: MemoryHostHttpServer } {
  const port = options.port ?? MEMORY_HOST_DEFAULT_PORT;
  const server = new MemoryHostHttpServer({
    verifyToken: (token) => options.store().verify(token),
    touchToken: (id) => options.store().touch(id),
    providerFor: (token) =>
      createOutboundMemoryProvider({
        db: options.db(),
        client: {
          name: token.name,
          transport: "http",
          workspaceId: token.workspaceId,
          includeHistory: token.includeHistory,
        },
      }),
  });
  let pending: Promise<void> = Promise.resolve();
  let shutDown = false;
  active = {
    shutdown() {
      shutDown = true;
      pending = pending.then(() => server.stop());
      return pending;
    },
  };
  return {
    server,
    status() {
      const error = server.getLastError();
      return {
        url: memoryHostEndpointUrl(server.getPort() ?? port),
        running: server.isRunning(),
        ...(error && !server.isRunning() ? { error } : {}),
      };
    },
    sync(wanted) {
      pending = pending.then(async () => {
        if (shutDown) return;
        if (wanted && !server.isRunning()) await server.start(port);
        if (!wanted && server.isRunning()) await server.stop();
      });
      return pending;
    },
  };
}
