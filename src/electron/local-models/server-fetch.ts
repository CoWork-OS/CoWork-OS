/** Requests to the engine's server on this computer. */
import { Agent, fetch as undiciFetch } from "undici";

let agent: Agent | null = null;

/**
 * Without the usual limit of five minutes for the first bytes: the server sends nothing before the
 * whole answer is there, and callers have their own limits. It also never takes a proxy that is set
 * for other addresses. The agent has to go to undici's own fetch, because Node's has another version.
 */
export const serverFetch: typeof fetch = (input, init) => {
  agent ??= new Agent({ headersTimeout: 0, bodyTimeout: 0 });
  return undiciFetch(input as string, {
    ...(init as object),
    dispatcher: agent,
  }) as unknown as Promise<Response>;
};
