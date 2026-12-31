import type { AddressInfo } from "net";
import { afterEach, beforeEach, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import type { RemoteConnectionStopReason } from "../../../shared/remote-connection";
import { RemoteGatewayClient } from "../remote-client";
import { ConnectionStoppedError } from "../reconnector";

type Answer = { ok: boolean; payload?: unknown; error?: { code: string; message: string } };

const signedIn: Answer = { ok: true, payload: { clientId: "client", scopes: ["admin"] } };
const refused = (code: string, message = "No"): Answer => ({ ok: false, error: { code, message } });

let host: WebSocketServer;
let client: RemoteGatewayClient | undefined;
let connectAnswer: Answer;
let answersPing: boolean;
let signIns: number;

/** A real socket on this computer that answers the sign-in as each test needs. */
function startHost(port = 0): Promise<void> {
  host = new WebSocketServer({ host: "127.0.0.1", port });
  host.on("connection", (socket: WebSocket) => {
    socket.on("message", (data) => {
      const frame = JSON.parse(data.toString());
      if (frame.method === "connect") signIns += 1;
      else if (!answersPing) return;
      const answer = frame.method === "connect" ? connectAnswer : { ok: true, payload: {} };
      socket.send(JSON.stringify({ type: "res", id: frame.id, ...answer }));
    });
  });
  return new Promise((resolve) => host.once("listening", resolve));
}
function stopHost(): Promise<void> {
  for (const socket of host.clients) socket.terminate();
  return new Promise((resolve) => host.close(() => resolve()));
}
const port = () => (host.address() as AddressInfo).port;

function createClient(autoReconnect = true): RemoteGatewayClient {
  client = new RemoteGatewayClient({
    url: `ws://127.0.0.1:${port()}`,
    token: "fixture",
    autoReconnect,
    reconnectIntervalMs: 20,
  });
  return client;
}
async function until(check: () => boolean): Promise<void> {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Did not happen in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

beforeEach(async () => {
  connectAnswer = signedIn;
  answersPing = true;
  signIns = 0;
  await startHost();
});
afterEach(async () => {
  client?.disconnect();
  client = undefined;
  await stopHost();
});

it("connects again after the host was gone", async () => {
  const connected = createClient();
  await connected.connect();
  const hostPort = port();
  await stopHost();
  await until(() => connected.getStatus().state === "reconnecting");
  await startHost(hostPort);
  await until(() => connected.getStatus().state === "connected");
  expect(signIns).toBe(2);
});

it.each<[string, Answer, RemoteConnectionStopReason]>([
  ["a refused token", refused("UNAUTHORIZED"), "token"],
  ["a host without this sign-in", refused("UNKNOWN_METHOD"), "version"],
  ["another protocol version", { ok: true, payload: { protocolVersion: 2 } }, "version"],
])("stops at %s", async (_name, answer, reason) => {
  connectAnswer = answer;
  const stopped = createClient();
  const error = await stopped.connect().catch((cause: unknown) => cause);
  expect(error).toBeInstanceOf(ConnectionStoppedError);
  expect((error as ConnectionStoppedError).reason).toBe(reason);
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(signIns).toBe(1);
  expect(stopped.getStatus().state).toBe("error");
  expect(host.clients.size).toBe(0);
});

it("waits out a block for too many wrong tokens, because it ends by itself", async () => {
  connectAnswer = refused("UNAUTHORIZED", "Too many failed attempts. Try again later.");
  const blocked = createClient();
  await expect(blocked.connect()).rejects.toThrow("Too many");
  connectAnswer = signedIn;
  await until(() => blocked.getStatus().state === "connected");
});

it("drops a connection that looks open but no longer answers", async () => {
  const silent = createClient(false);
  await silent.connect();
  expect(await silent.checkAlive(200)).toBe(true);
  answersPing = false;
  expect(await silent.checkAlive(50)).toBe(false);
  expect(silent.getStatus().state).toBe("disconnected");
});

it("ends a try that is still running when disconnected", async () => {
  const cancelled = createClient();
  const connecting = cancelled.connect();
  cancelled.disconnect();
  await expect(connecting).rejects.toThrow("Disconnected");
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(cancelled.getStatus().state).toBe("disconnected");
  expect(signIns).toBe(0);
});
