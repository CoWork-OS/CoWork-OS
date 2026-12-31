import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PHONE_SCREEN_CHANNELS as C, type PhoneInput } from "../../../shared/phone-screen";
import type { Phones } from "../../phone/phone-host";
import type { StreamListener } from "../../phone/phone-stream";
import { GUEST_EVENT_ALLOWLIST } from "../../security/guest-event-allowlist";
import { GUEST_IPC_ALLOWLIST } from "../../security/guest-ipc-allowlist";
import { setupPhoneScreenHandlers } from "../phone-screen-handlers";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, data?: unknown) => unknown>(),
}));
vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, handler: (event: unknown, data?: unknown) => unknown) =>
      handlers.set(name, handler),
  },
}));

class Page extends EventEmitter {
  readonly sent: unknown[][] = [];
  constructor(readonly id: number) {
    super();
  }
  isDestroyed = () => false;
  send = (...sent: unknown[]) => this.sent.push(sent);
}

const viewId = "3f0e8f7a-1d8c-4c6b-9a34-6f1f6d1d2c11";
const deviceId = "phone:R58M";
const streams: Array<{ listener: StreamListener; stopped: boolean; inputs: PhoneInput[] }> = [];
const phones: Phones = {
  available: async () => true,
  list: async () => ({
    devices: [{ id: deviceId, name: "Phone", detail: "", kind: "phone", state: "on" }],
  }),
  start: async () => {},
  turnOff: async () => {},
  quit: () => {},
  open: async (_device, _request, listener) => {
    const entry = { listener, stopped: false, inputs: [] as PhoneInput[] };
    streams.push(entry);
    return {
      drawn: () => {},
      resize: () => {},
      input: async (input) => {
        entry.inputs.push(input);
        return {};
      },
      picture: async () => Buffer.alloc(0),
      stop: () => {
        entry.stopped = true;
      },
    };
  },
};
const isOwner = vi.fn(() => true);
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Like Electron, which turns a thrown error into a rejected call. */
const call = async (page: Page, channel: string, data?: unknown) =>
  handlers.get(channel)!({ sender: page }, data);
const open = { viewId, deviceId, start: false, side: 1000 };
const calls = Object.values(C).filter((channel) => channel !== C.EVENT);

describe("phone screen IPC", () => {
  beforeEach(() => {
    handlers.clear();
    streams.length = 0;
    isOwner.mockReturnValue(true);
    setupPhoneScreenHandlers({ isOwner, phones });
  });

  it("answers only the owner's own windows, and is not on a guest's lists", async () => {
    isOwner.mockReturnValue(false);
    expect([...handlers.keys()].sort()).toEqual([...calls].sort());
    for (const channel of calls) {
      await expect(call(new Page(1), channel, open)).rejects.toThrow("own window");
      expect(GUEST_IPC_ALLOWLIST.has(channel)).toBe(false);
    }
    expect(GUEST_EVENT_ALLOWLIST.has(C.EVENT)).toBe(false);
  });

  it("sends a view's events to its own window only", async () => {
    const [mine, other] = [new Page(1), new Page(2)];
    await call(mine, C.OPEN, open);
    await settle();
    streams[0].listener.frame({ id: 1, kind: "jpeg", orientation: 1, data: new Uint8Array(1) });
    expect(mine.sent.map(([channel]) => channel)).toEqual([C.EVENT, C.EVENT, C.EVENT]);
    expect(other.sent).toEqual([]);
    const input = { kind: "key", key: "enter" };
    await expect(call(other, C.INPUT, { viewId, input })).rejects.toThrow("no longer open");
    await call(mine, C.INPUT, { viewId, input });
    expect(streams[0].inputs).toEqual([input]);
  });

  it.each([
    ["did-start-navigation", { isMainFrame: true, isSameDocument: false }],
    ["render-process-gone", {}],
    ["destroyed", {}],
  ])("closes the view on %s", async (event, details) => {
    const page = new Page(1);
    await call(page, C.OPEN, open);
    await settle();
    page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true });
    page.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
    expect(streams[0].stopped).toBe(false);
    page.emit(event, details);
    expect(streams[0].stopped).toBe(true);
  });

  it("listens to a window once, however many phones it shows", async () => {
    const page = new Page(1);
    for (let i = 0; i < 5; i += 1) await call(page, C.OPEN, open);
    expect(page.listenerCount("destroyed")).toBe(1);
  });

  it.each([
    [C.OPEN, { ...open, deviceId: "R58M; reboot" }],
    [C.OPEN, { ...open, deviceId: "phone:-s" }],
    [C.OPEN, { ...open, deviceId: "emulator:../../x" }],
    [C.OPEN, { ...open, side: 100_000 }],
    [C.OPEN, { ...open, viewId: "1" }],
    [C.OPEN, { ...open, command: "x" }],
    [C.INPUT, { viewId, input: { kind: "shell", text: "ls" } }],
    [C.INPUT, { viewId, input: { kind: "button", button: "power" } }],
    [C.INPUT, { viewId, input: { kind: "touch", phase: "down", points: [[0.5, 1.5]] } }],
    [C.INPUT, { viewId, input: { kind: "touch", phase: "down", points: [["0;ls", 0]] } }],
    [C.INPUT, { viewId, input: { kind: "touch", phase: "down", points: [] } }],
    [C.INPUT, { viewId, input: { kind: "text", text: "x".repeat(5_001) } }],
    [C.DRAWN, { viewId, frameId: -1 }],
    [C.SHOW, { viewId, visible: "yes" }],
    [C.PICTURE, null],
  ])("refuses what is not a proper request: %s %j", async (channel, data) => {
    await expect(call(new Page(1), channel, data)).rejects.toThrow("Invalid phone screen request");
    expect(streams).toEqual([]);
  });
});
