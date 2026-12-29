import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CONNECTOR_SCREEN_LIMITS,
  type ConnectorScreenView,
} from "../../../shared/connector-screens";
import {
  CONNECTOR_SCREEN_HEIGHT,
  ConnectorScreenBridge,
  type ConnectorScreenHandlers,
} from "../connector-screen-bridge";

const view: ConnectorScreenView = {
  id: "screen-1",
  serverId: "tickets",
  serverName: "Tickets",
  title: "Board",
  url: "cowork-preview://local/x",
  hosts: [],
  blockedHosts: [],
  tool: { name: "show_board" },
  input: { q: "open" },
  result: { content: [], structuredContent: { open: 2 }, _meta: { note: "page only" } },
  viewState: { tab: "open" },
  own: true,
  connected: true,
};

let now: number;
let posted: Any[];
let frame: { postMessage: (message: unknown, target: string) => void };
let handlers: { [K in keyof ConnectorScreenHandlers]: ReturnType<typeof vi.fn> };

beforeEach(() => {
  now = 0;
  posted = [];
  frame = {
    postMessage: (message, target) => {
      expect(target).toBe("*");
      posted.push(message);
    },
  };
  handlers = {
    onReady: vi.fn(),
    onResize: vi.fn(),
    hostContext: vi.fn(() => ({ theme: "dark" })),
    callTool: vi.fn(async () => ({ content: [], structuredContent: { open: 1 } })),
    listTools: vi.fn(async () => [{ name: "close_ticket" }]),
    saveViewState: vi.fn(async () => true),
    saveModelContext: vi.fn(async () => true),
    sendMessage: vi.fn(async () => true),
    openLink: vi.fn(async () => true),
  };
});
afterEach(() => vi.useRealTimers());

function start(overrides: Partial<ConnectorScreenView> = {}) {
  posted = [];
  const bridge = new ConnectorScreenBridge(
    () => frame as Any,
    { ...view, ...overrides },
    handlers as Any,
    () => now,
  );
  const send = (data: unknown, source: unknown = frame) => bridge.handle({ source, data });
  let id = 0;
  const request = async (method: string, params: unknown = {}) => {
    now += 100;
    send({ jsonrpc: "2.0", id: (id += 1), method, params });
    const asked = id;
    await vi.waitFor(() => expect(posted.some((message) => message.id === asked)).toBe(true));
    return posted.find((message) => message.id === asked);
  };
  return { bridge, send, request };
}

describe("ConnectorScreenBridge", () => {
  it("introduces the app, then gives the page its data once it is ready", async () => {
    const { send, request } = start();
    const { result } = await request("ui/initialize");
    expect(result).toMatchObject({
      hostInfo: { name: "CoWork OS" },
      hostContext: {
        theme: "dark",
        viewState: { tab: "open" },
        displayMode: "inline",
        toolInfo: { tool: { name: "show_board" } },
      },
    });
    expect(handlers.onReady).not.toHaveBeenCalled();
    posted = [];
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    expect(posted).toEqual([
      {
        jsonrpc: "2.0",
        method: "ui/notifications/tool-input",
        params: { arguments: { q: "open" } },
      },
      { jsonrpc: "2.0", method: "ui/notifications/tool-result", params: view.result },
    ]);
    expect(handlers.onReady).toHaveBeenCalledTimes(1);
  });

  it("listens to its own frame only", () => {
    const { send } = start();
    const message = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x" } };
    expect(send(message, { postMessage: vi.fn() })).toBe(false);
    expect(send(message, null)).toBe(false);
    expect(send({ ...message, jsonrpc: "1.0" })).toBe(false);
    expect(send("tools/call")).toBe(false);
    expect(handlers.callTool).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it("passes a call on, and tells the page why one was refused", async () => {
    const { request } = start();
    expect(
      (await request("tools/call", { name: "close_ticket", arguments: { id: 1 } })).result,
    ).toEqual({ content: [], structuredContent: { open: 1 } });
    expect(handlers.callTool).toHaveBeenCalledWith("close_ticket", { id: 1 });
    handlers.callTool.mockRejectedValueOnce(new Error("Close a ticket was not allowed."));
    expect((await request("tools/call", { name: "close_ticket" })).error).toEqual({
      code: -32000,
      message: "Close a ticket was not allowed.",
    });
    handlers.callTool.mockClear();
    const big = "x".repeat(CONNECTOR_SCREEN_LIMITS.toolArgumentBytes);
    expect((await request("tools/call", { name: "a", arguments: { big } })).error.code).toBe(
      -32602,
    );
    expect((await request("tools/call", {})).error.code).toBe(-32602);
    expect(handlers.callTool).not.toHaveBeenCalled();
  });

  it("saves state, but not from a copy, and not more than its size", async () => {
    const { request } = start();
    expect((await request("ui/set-view-state", { state: { tab: "all" } })).result).toEqual({});
    expect(handlers.saveViewState).toHaveBeenLastCalledWith('{"tab":"all"}');
    await request("ui/set-view-state", { state: null });
    expect(handlers.saveViewState).toHaveBeenLastCalledWith(null);
    handlers.saveViewState.mockClear();
    const big = "x".repeat(CONNECTOR_SCREEN_LIMITS.viewStateBytes);
    for (const state of ["text", [1], { big }])
      expect((await request("ui/set-view-state", { state })).error.code).toBe(-32602);
    const copy = start({ own: false });
    expect((await copy.request("ui/set-view-state", { state: {} })).error.message).toContain(
      "read-only",
    );
    expect(handlers.saveViewState).not.toHaveBeenCalled();
  });

  it("sends text only, and says so when the person declined", async () => {
    const { request } = start();
    const text = (value: string) => ({ type: "text", text: value });
    await request("ui/message", { content: [text("Which first?"), { type: "image" }, text("2")] });
    expect(handlers.sendMessage).toHaveBeenCalledWith("Which first?\n\n2");
    expect((await request("ui/message", { content: [{ type: "image" }] })).error.code).toBe(-32602);
    handlers.sendMessage.mockResolvedValueOnce(false);
    expect((await request("ui/message", { content: [text("Hi")] })).error.message).toContain(
      "not sent",
    );
    handlers.openLink.mockResolvedValueOnce(false);
    expect((await request("ui/open-link", { url: "https://a.example" })).error.message).toContain(
      "not opened",
    );
  });

  it("keeps the height within bounds", () => {
    const { send } = start();
    const size = (height: unknown) =>
      send({ jsonrpc: "2.0", method: "ui/notifications/size-changed", params: { height } });
    size(1);
    size(400.2);
    size(99_999);
    expect(handlers.onResize.mock.calls.flat()).toEqual([
      CONNECTOR_SCREEN_HEIGHT.min,
      401,
      CONNECTOR_SCREEN_HEIGHT.max,
    ]);
    for (const bad of [0, -5, "tall", undefined]) size(bad);
    expect(handlers.onResize).toHaveBeenCalledTimes(3);
  });

  it("stops a page that floods it, and lets it go on a second later", async () => {
    const { send, request } = start();
    for (let i = 0; i < 200; i += 1)
      send({ jsonrpc: "2.0", id: `flood-${i}`, method: "tools/call", params: { name: "x" } });
    expect(handlers.callTool.mock.calls.length).toBeLessThanOrEqual(60);
    now += 1000;
    expect((await request("ping")).result).toEqual({});
  });

  it("answers what it does not support", async () => {
    const { request } = start();
    expect((await request("sampling/createMessage")).error.code).toBe(-32601);
    expect((await request("ui/request-display-mode", { mode: "fullscreen" })).result).toEqual({
      mode: "inline",
    });
  });

  it("lets a page save before it goes, without waiting for ever", async () => {
    vi.useFakeTimers();
    const { bridge, send } = start();
    // Not ready: nothing to save.
    await bridge.teardown(500);
    expect(posted).toEqual([]);

    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    const saved = bridge.teardown(500);
    const asked = posted.at(-1);
    expect(asked.method).toBe("ui/resource-teardown");
    expect(send({ jsonrpc: "2.0", id: asked.id, result: {} })).toBe(true);
    await saved;

    now += 1000;
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    let done = false;
    void bridge.teardown(500).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });

  it("finishes putting a page away once it was told to close", async () => {
    const { bridge, send } = start();
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    const gone = vi.fn();
    bridge.close(500, gone);
    const asked = posted.filter((message) => message.method === "ui/resource-teardown");
    // The card changed its mind and back again: the page still goes, and is told once.
    bridge.close(500, gone);
    send({ jsonrpc: "2.0", id: asked[0].id, result: {} });
    await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
    expect(posted.filter((message) => message.method === "ui/resource-teardown")).toHaveLength(1);
  });

  it("tells a ready page about a new theme", () => {
    const { bridge, send } = start();
    bridge.contextChanged({ theme: "light" });
    expect(posted).toEqual([]);
    send({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
    bridge.contextChanged({ theme: "light" });
    expect(posted.at(-1)).toEqual({
      jsonrpc: "2.0",
      method: "ui/notifications/host-context-changed",
      params: { theme: "light" },
    });
  });
});
