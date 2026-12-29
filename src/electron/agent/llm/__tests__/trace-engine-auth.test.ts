import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTraceEngineConnection, TraceEngineAuth } from "../trace-engine-auth";

const home = vi.hoisted(() => ({ dir: "" }));

vi.mock("node:os", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:os")>()),
  homedir: () => home.dir,
}));

type Reply = [status: number, body: Record<string, unknown>];

describe("Trace Engine connection", () => {
  let server: Server;
  let port: number;
  let stateDir: string;
  let tokenReplies: Reply[];
  let holdCode: boolean;
  let redirectTo: string;
  let requests: Array<{ url?: string; body: Record<string, string> }>;
  const openExternal = vi.fn<(url: string) => Promise<void>>();

  const approved = (baseUrl = `http://127.0.0.1:${port}/v1`): Reply => [
    200,
    { access_token: "disposable", base_url: baseUrl },
  ];

  beforeEach(async () => {
    home.dir = await mkdtemp(path.join(tmpdir(), "trace-engine-"));
    vi.stubEnv("APPDATA", home.dir);
    vi.stubEnv("XDG_CONFIG_HOME", home.dir);
    openExternal.mockReset().mockResolvedValue(undefined);
    tokenReplies = [];
    holdCode = false;
    redirectTo = "";
    requests = [];
    server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      requests.push({ url: request.url, body: JSON.parse(body) });
      if (holdCode) return;
      const reply: Reply | undefined =
        request.url === "/oauth/device_authorization"
          ? [200, { device_code: "device-1", user_code: "TULIP-42", expires_in: 300, interval: 1 }]
          : tokenReplies.shift();
      if (redirectTo && request.url === "/oauth/token") {
        response.writeHead(307, { Location: redirectTo }).end();
        return;
      }
      // With no reply queued, hold the request open as Trace Engine does while the person decides.
      if (reply) response.writeHead(reply[0]).end(JSON.stringify(reply[1]));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
    stateDir =
      process.platform === "darwin"
        ? path.join(home.dir, "Library", "Application Support", "TraceEngine")
        : path.join(home.dir, "TraceEngine");
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, "gateway.json"), JSON.stringify({ port }));
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(home.dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  it("returns the address and key once the person approves", async () => {
    tokenReplies = [[400, { error: "authorization_pending" }], approved()];
    const auth = new TraceEngineAuth(openExternal);

    await expect(auth.begin()).resolves.toBe("TULIP-42");
    await expect(auth.waitForApproval()).resolves.toEqual({
      baseUrl: `http://127.0.0.1:${port}/v1`,
      apiKey: "disposable",
    });
    expect(requests[0].body).toEqual({ client_name: "CoWork OS" });
    expect(requests.at(-1)?.body.device_code).toBe("device-1");
    expect(openExternal).not.toHaveBeenCalled();
  });

  it.each([
    ["access_denied", "denied"],
    ["expired_token", "not approved in time"],
    ["something_else", "Could not connect"],
  ])("explains %s", async (error, message) => {
    tokenReplies = [[400, { error }]];
    const auth = new TraceEngineAuth(openExternal);
    await auth.begin();
    await expect(auth.waitForApproval()).rejects.toThrow(message);
  });

  it.each(["https://example.com/v1", "http://127.0.0.1.example.com/v1", "http://192.168.1.5/v1"])(
    "rejects the address %s",
    async (baseUrl) => {
      tokenReplies = [approved(baseUrl)];
      const auth = new TraceEngineAuth(openExternal);
      await auth.begin();
      await expect(auth.waitForApproval()).rejects.toThrow("invalid response");
    },
  );

  it("returns nothing when cancelled while waiting", async () => {
    const auth = new TraceEngineAuth(openExternal);
    await auth.begin();
    const waiting = auth.waitForApproval();
    await vi.waitFor(() => expect(requests).toHaveLength(2));
    auth.cancel();
    await expect(waiting).resolves.toBeNull();
  });

  it("can be cancelled before the code arrives", async () => {
    holdCode = true;
    const auth = new TraceEngineAuth(openExternal);
    const starting = auth.begin();
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    auth.cancel();
    await expect(starting).resolves.toBeNull();
    await expect(auth.waitForApproval()).resolves.toBeNull();
    expect(requests).toHaveLength(1);
  });

  it("does not follow a redirect with the device code", async () => {
    let redirected = false;
    const elsewhere = createServer((_, response) => {
      redirected = true;
      response.end("{}");
    });
    await new Promise<void>((resolve) => elsewhere.listen(0, "127.0.0.1", resolve));
    redirectTo = `http://127.0.0.1:${(elsewhere.address() as AddressInfo).port}/`;
    const auth = new TraceEngineAuth(openExternal);
    await auth.begin();
    await expect(auth.waitForApproval()).rejects.toThrow("Could not reach Trace Engine");
    expect(redirected).toBe(false);
    await new Promise((resolve) => elsewhere.close(resolve));
  });

  it("opens Trace Engine when it is not running, and can be cancelled meanwhile", async () => {
    await rm(path.join(stateDir, "gateway.json"));
    const auth = new TraceEngineAuth(openExternal);
    const starting = auth.begin();
    await vi.waitFor(() => expect(openExternal).toHaveBeenCalledWith("traceengine://connect"));
    auth.cancel();
    await expect(starting).resolves.toBeNull();
  });

  it("says where to get Trace Engine when it cannot be opened", async () => {
    await rm(path.join(stateDir, "gateway.json"));
    openExternal.mockRejectedValue(new Error("No application"));
    await expect(new TraceEngineAuth(openExternal).begin()).rejects.toThrow(
      "https://www.yourtraceapp.com/engine/",
    );
  });

  it("fills in only the Trace Engine provider and keeps a chosen model", () => {
    const connection = { baseUrl: "http://127.0.0.1:47631/v1", apiKey: "disposable" };
    const settings = {
      providerType: "openai" as const,
      modelKey: "gpt-5.4-mini",
      customProviders: { omlx: { model: "qwen" } },
    };
    const connected = applyTraceEngineConnection(settings, connection);
    expect(connected).toEqual({
      ...settings,
      customProviders: {
        omlx: { model: "qwen" },
        "trace-engine": { ...connection, model: "default" },
      },
    });
    connected.customProviders!["trace-engine"].model = "gemma4:e4b";
    expect(
      applyTraceEngineConnection(connected, connection).customProviders?.["trace-engine"].model,
    ).toBe("gemma4:e4b");
  });
});
