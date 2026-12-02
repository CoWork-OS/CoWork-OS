import { createHmac } from "node:crypto";
import http from "node:http";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MCPEventService } from "../MCPEventService";
import { MCPSettingsManager } from "../../settings";
import type { EventTrigger } from "../../../triggers/types";

vi.mock("electron", () => ({ safeStorage: undefined }));

const key = Buffer.alloc(32, 7).toString("base64");
const running: MCPEventService[] = [];
const listeners: http.Server[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.stop()));
  await Promise.all(
    listeners
      .splice(0)
      .map((server) => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  delete process.env.COWORK_MCP_EVENTS_KEY;
  delete process.env.COWORK_MCP_EVENTS_PUBLIC_URL;
});

function trigger(delivery: "webhook" | "poll"): EventTrigger {
  return {
    id: "trigger-1",
    name: "Review comments",
    enabled: true,
    source: "mcp_event",
    conditions: [],
    action: {
      type: "create_task",
      config: {
        prompt: "Review the comment",
        mcpEvent: {
          serverId: "server-1",
          name: "comment.created",
          arguments: { document_id: "doc-1" },
          delivery,
          ...(delivery === "webhook" ? { callbackUrl: "https://events.example" } : {}),
        },
      },
    },
    workspaceId: "workspace-1",
    cooldownMs: 0,
    fireCount: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

function fixture(delivery: "webhook" | "poll", port = 0) {
  vi.spyOn(MCPSettingsManager, "getServer").mockReturnValue({
    id: "server-1",
    name: "Server",
    enabled: true,
    transport: "stdio",
  });
  const db = new Database(":memory:");
  const active = new Map([["trigger-1", trigger(delivery)]]);
  const triggers = {
    listTriggers: () => [...active.values()],
    getTrigger: (id: string) => active.get(id),
    addTrigger: vi.fn(async (input: Any) => {
      const added = { ...input, id: "trigger-2" } as EventTrigger;
      active.set(added.id, added);
      return added;
    }),
    evaluateEvent: vi.fn(async () => {}),
  };
  const client = {
    acquireForExecutor: vi.fn(),
    releaseForExecutor: vi.fn(async () => {}),
    getServerStatus: vi.fn(() => ({ status: "connected" })),
    connectServer: vi.fn(async () => {}),
    requestServerEventMethod: vi.fn(async (_server: string, method: string) => {
      if (method === "events/subscribe")
        return {
          id: "sub-1",
          refreshBefore: new Date(Date.now() + 3_600_000).toISOString(),
          cursor: null,
        };
      if (method === "events/poll")
        return {
          events: [
            {
              eventId: "evt-1",
              name: "comment.created",
              timestamp: new Date().toISOString(),
              data: { text: "Please add dates" },
            },
          ],
          cursor: "cursor-1",
          hasMore: false,
          nextPollMs: 30_000,
        };
      return {};
    }),
  };
  const service = new MCPEventService(db, client as Any, triggers as Any, port);
  running.push(service);
  return { db, active, triggers, client, service };
}

describe("MCPEventService", () => {
  async function occupiedPort() {
    const listener = http.createServer((_req, res) => res.end("other profile"));
    listeners.push(listener);
    await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
    return (listener.address() as { port: number }).port;
  }

  it("selects another loopback port and accepts signed webhooks without disrupting another profile", async () => {
    vi.stubEnv("COWORK_MCP_EVENTS_PORT", "");
    vi.stubEnv("COWORK_MCP_EVENTS_PUBLIC_URL", "");
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const occupied = await occupiedPort();
    const { db, active, service } = fixture("webhook", occupied);
    active.clear();
    await service.start();
    const port = service.receiverPort();
    expect(port).toBeTruthy();
    expect(port).not.toBe(occupied);
    active.set("trigger-1", trigger("webhook"));
    await service.sync();
    const row = db.prepare("SELECT * FROM mcp_event_subscriptions").get() as Any;
    const secret = (service as Any).decryptSecret(row.secret_encrypted) as string;
    const body = JSON.stringify({ type: "verification", challenge: "fallback-port-challenge" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
      .update(`verification.${timestamp}.${body}`)
      .digest("base64");
    const response = await fetch(`http://127.0.0.1:${port}/mcp-events/trigger-1`, {
      method: "POST",
      body,
      headers: {
        "webhook-id": "verification",
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ challenge: "fallback-port-challenge" });
    await service.stop();
    expect(await (await fetch(`http://127.0.0.1:${occupied}`)).text()).toBe("other profile");
    db.close();
  });

  it.each(["port", "public callback"])(
    "preserves an explicit %s and continues polling when the receiver port is occupied",
    async (setting) => {
      const occupied = await occupiedPort();
      vi.stubEnv("COWORK_MCP_EVENTS_PORT", setting === "port" ? String(occupied) : "");
      vi.stubEnv(
        "COWORK_MCP_EVENTS_PUBLIC_URL",
        setting === "public callback" ? "https://events.example" : "",
      );
      vi.spyOn(console, "warn").mockImplementation(() => {});
      const { db, triggers, service } = fixture("poll", occupied);
      await service.start();
      expect(service.receiverPort()).toBeNull();
      expect(triggers.evaluateEvent).toHaveBeenCalledOnce();
      db.close();
    },
  );

  it("keeps existing webhook routing fixed and reports a binding failure before subscribing", async () => {
    vi.stubEnv("COWORK_MCP_EVENTS_PORT", "");
    vi.stubEnv("COWORK_MCP_EVENTS_PUBLIC_URL", "");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const { db, client, service } = fixture("webhook", await occupiedPort());
    await service.start();
    expect(service.receiverPort()).toBeNull();
    expect(client.requestServerEventMethod).not.toHaveBeenCalled();
    expect(await service.status()).toContainEqual(
      expect.objectContaining({
        status: "error",
        error: expect.stringContaining("receiver unavailable"),
      }),
    );
    db.close();
  });

  it("holds the server connection across task completion and reconnects after restart", async () => {
    const { db, active, client, service } = fixture("poll");
    client.getServerStatus.mockReturnValue({ status: "disconnected" });
    await service.start();
    expect(client.acquireForExecutor).toHaveBeenCalledWith("mcp-event:trigger-1", "server-1");
    expect(client.connectServer).toHaveBeenCalledWith("server-1");
    active.clear();
    await service.sync();
    expect(client.releaseForExecutor).toHaveBeenCalledWith("mcp-event:trigger-1");
    db.close();
  });

  it("uses polling for a chat monitor when no public callback is configured", async () => {
    const { db, triggers, client, service } = fixture("poll");
    (client as Any).listServerEvents = vi.fn(async () => [
      {
        name: "comment.created",
        delivery: ["webhook", "poll"],
        inputSchema: { type: "object" },
        payloadSchema: { type: "object" },
      },
    ]);
    await service.start();
    await service.createFromTask({
      serverId: "server-1",
      eventName: "comment.created",
      arguments: { document_id: "doc-2" },
      instructions: "Review the new comment",
      workspaceId: "workspace-1",
      taskId: "task-1",
    });
    expect(triggers.addTrigger).toHaveBeenCalledWith(
      expect.objectContaining({
        action: expect.objectContaining({
          config: expect.objectContaining({
            runMode: "thread_follow_up",
            mcpEvent: expect.objectContaining({ delivery: "poll" }),
          }),
        }),
      }),
    );
    db.close();
  });

  it("reuses an explicit poll monitor when a webhook base URL is configured", async () => {
    process.env.COWORK_MCP_EVENTS_PUBLIC_URL = "https://events.example";
    const { db, triggers, client, service } = fixture("poll");
    (client as Any).listServerEvents = vi.fn(async () => [
      {
        name: "comment.created",
        delivery: ["webhook", "poll"],
        inputSchema: { type: "object" },
        payloadSchema: { type: "object" },
      },
    ]);
    await service.start();
    const input = {
      serverId: "server-1",
      eventName: "comment.created",
      arguments: { document_id: "doc-2" },
      instructions: "Review the new comment",
      delivery: "poll" as const,
      workspaceId: "workspace-1",
      taskId: "task-1",
    };
    const first = await service.createFromTask(input);
    const second = await service.createFromTask(input);
    expect(second.triggerId).toBe(first.triggerId);
    expect(triggers.addTrigger).toHaveBeenCalledOnce();
    db.close();
  });

  it("reconciles a removal requested while polling is in progress", async () => {
    const { db, active, client, service } = fixture("poll");
    let releasePoll: () => void = () => {};
    const pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });
    const original = client.requestServerEventMethod.getMockImplementation()!;
    client.requestServerEventMethod.mockImplementation(async (...args: Any[]) => {
      if (args[1] === "events/poll") await pollGate;
      return original(...args);
    });
    const starting = service.start();
    await vi.waitFor(() => expect(client.requestServerEventMethod).toHaveBeenCalled());
    active.clear();
    const removing = service.sync();
    releasePoll();
    await Promise.all([starting, removing]);
    expect(db.prepare("SELECT COUNT(*) AS count FROM mcp_event_subscriptions").get()).toEqual({
      count: 0,
    });
    db.close();
  });

  it("persists a poll cursor only after accepting the event", async () => {
    const { db, triggers, client, service } = fixture("poll");
    await service.start();
    expect(triggers.evaluateEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "mcp_event",
        eventId: "server-1:evt-1",
        fields: expect.objectContaining({ subscriptionTriggerId: "trigger-1" }),
      }),
    );
    expect(db.prepare("SELECT cursor FROM mcp_event_subscriptions").get()).toEqual({
      cursor: "cursor-1",
    });
    expect(client.requestServerEventMethod).toHaveBeenCalledWith(
      "server-1",
      "events/poll",
      expect.objectContaining({ name: "comment.created", cursor: null }),
    );
    db.close();
  });

  it("verifies webhook signatures, echoes challenges, and rejects forged deliveries", async () => {
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const { db, triggers, service } = fixture("webhook");
    await service.start();
    const port = service.receiverPort();
    expect(port).toBeTruthy();
    const row = db.prepare("SELECT * FROM mcp_event_subscriptions").get() as Any;
    expect(row.secret_encrypted).toMatch(/^env:/);
    const secret = (service as Any).decryptSecret(row.secret_encrypted) as string;
    const post = async (value: Record<string, unknown>, valid = true, webhookId?: string) => {
      const body = JSON.stringify(value);
      const id = webhookId ?? String(value.eventId || "msg_verification_1");
      const timestamp = String(Math.floor(Date.now() / 1000));
      const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
        .update(`${id}.${timestamp}.${body}`)
        .digest("base64");
      return fetch(`http://127.0.0.1:${port}/mcp-events/trigger-1`, {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "webhook-id": id,
          "webhook-timestamp": timestamp,
          "webhook-signature": `v1,${valid ? signature : "bad"}`,
          "x-mcp-subscription-id": "sub-1",
        },
      });
    };
    const challenge = await post({ type: "verification", challenge: "one-use-challenge" });
    expect(challenge.status).toBe(200);
    expect(await challenge.json()).toEqual({ challenge: "one-use-challenge" });
    const event = {
      eventId: "evt-2",
      name: "comment.created",
      timestamp: new Date().toISOString(),
      data: { text: "Review this" },
    };
    expect((await post(event, false)).status).toBe(401);
    expect(triggers.evaluateEvent).not.toHaveBeenCalled();
    expect((await post(event)).status).toBe(200);
    expect(triggers.evaluateEvent).toHaveBeenCalledOnce();

    // SEP-3415: webhook-id identifies the delivered message and is not derived from eventId.
    const spec = { ...event, eventId: "evt-3" };
    expect((await post(spec, true, "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W")).status).toBe(200);
    expect(triggers.evaluateEvent).toHaveBeenCalledTimes(2);
    // A sender retry reuses the webhook-id with a fresh timestamp and signature. It is accepted
    // and handed to the trigger engine under the same eventId, which is what it deduplicates on.
    expect((await post(spec, true, "msg_2KWPBgLlAfxdpx2AI54pPJ85f4W")).status).toBe(200);
    expect(triggers.evaluateEvent).toHaveBeenCalledTimes(3);
    const calls = triggers.evaluateEvent.mock.calls as Any[][];
    expect(calls[1][0].eventId).toBe("server-1:evt-3");
    expect(calls[2][0].eventId).toBe("server-1:evt-3");
    // The signature still covers webhook-id: a wrong secret is rejected whatever the id.
    expect((await post({ ...spec, eventId: "evt-4" }, false, "msg_other")).status).toBe(401);
    expect(triggers.evaluateEvent).toHaveBeenCalledTimes(3);

    // A signed event that is not a valid occurrence is answered 410 Gone, not 503 or 400. SEP-3415
    // senders retry other non-2xx responses and treat 410 as a rejected delivery that is not
    // retried. The trigger engine is never called.
    const { eventId: _omitted, ...withoutEventId } = event;
    const invalid: Array<[string, Record<string, unknown>]> = [
      ["missing eventId", withoutEventId],
      ["non-string eventId", { ...event, eventId: 42 }],
      ["wrong name", { ...event, name: "comment.deleted" }],
      ["bad timestamp", { ...event, timestamp: "not-a-date" }],
      ["non-object data", { ...event, data: "text" }],
      ["array data", { ...event, data: [] }],
    ];
    for (const [label, value] of invalid) {
      const res = await post(value, true, "msg_invalid");
      expect(res.status, label).toBe(410);
    }
    expect(triggers.evaluateEvent).toHaveBeenCalledTimes(3);
    db.close();
  });

  it("unsubscribes when the owning trigger is removed", async () => {
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const { db, active, client, service } = fixture("webhook");
    await service.start();
    active.clear();
    await service.sync();
    expect(client.requestServerEventMethod).toHaveBeenCalledWith(
      "server-1",
      "events/unsubscribe",
      expect.objectContaining({
        name: "comment.created",
        delivery: expect.objectContaining({ mode: "webhook" }),
      }),
    );
    expect(db.prepare("SELECT COUNT(*) AS count FROM mcp_event_subscriptions").get()).toEqual({
      count: 0,
    });
    db.close();
  });

  it("surfaces a server-reported webhook delivery failure and retries refresh", async () => {
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const { db, client, service } = fixture("webhook");
    client.requestServerEventMethod.mockResolvedValueOnce({
      id: "sub-1",
      refreshBefore: new Date(Date.now() + 3_600_000).toISOString(),
      cursor: null,
      deliveryStatus: { active: false, lastError: "timeout" },
    });
    await service.start();
    const row = db
      .prepare("SELECT status, last_error, next_poll_at FROM mcp_event_subscriptions")
      .get() as Any;
    expect(row.status).toBe("error");
    expect(row.last_error).toContain("timeout");
    expect(row.next_poll_at).toBeLessThan(Date.now() + 31_000);
    db.close();
  });

  it("treats an already absent remote subscription as removed", async () => {
    process.env.COWORK_MCP_EVENTS_KEY = key;
    const { db, active, client, service } = fixture("webhook");
    await service.start();
    active.clear();
    client.requestServerEventMethod.mockRejectedValueOnce(
      Object.assign(new Error("NotFound"), { code: -32011 }),
    );
    await service.sync();
    expect(db.prepare("SELECT COUNT(*) AS count FROM mcp_event_subscriptions").get()).toEqual({
      count: 0,
    });
    db.close();
  });
});
