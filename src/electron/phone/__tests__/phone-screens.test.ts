import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PhoneDevice, PhoneList, PhoneViewEvent } from "../../../shared/phone-screen";
import type { Phones, StreamRequest } from "../phone-host";
import { PhoneScreens } from "../phone-screens";
import type { StreamListener } from "../phone-stream";

const device = (over: Partial<PhoneDevice> = {}): PhoneDevice => ({
  id: "emulator:Pixel_9",
  name: "Pixel 9",
  detail: "Android 16 emulator",
  kind: "emulator",
  state: "on",
  ...over,
});
const PHONE = device({ id: "phone:R58M", name: "Kitchen phone", kind: "phone" });
const settle = () => vi.advanceTimersByTimeAsync(0);
const JPEG = { kind: "jpeg", orientation: 1, data: new Uint8Array([1]) } as const;

function setup(devices: PhoneDevice[] = [device()]) {
  const list: PhoneList = { devices };
  const streams: Array<{
    device: PhoneDevice;
    request: StreamRequest;
    listener: StreamListener;
    stopped: boolean;
    stream: Record<"drawn" | "resize" | "input" | "picture" | "stop", ReturnType<typeof vi.fn>>;
  }> = [];
  const phones = {
    available: vi.fn(async () => true),
    list: vi.fn(async () => structuredClone(list)),
    start: vi.fn(async (_device: PhoneDevice, _signal: AbortSignal) => {}),
    open: vi.fn(async (one: PhoneDevice, request: StreamRequest, listener: StreamListener) => {
      const entry = {
        device: one,
        request,
        listener,
        stopped: false,
        stream: {
          drawn: vi.fn(),
          resize: vi.fn(),
          input: vi.fn(async () => ({})),
          picture: vi.fn(async () => Buffer.from("png")),
          stop: vi.fn(() => {
            entry.stopped = true;
          }),
        },
      };
      streams.push(entry);
      return entry.stream;
    }),
    turnOff: vi.fn(async (_device: PhoneDevice) => {}),
    quit: vi.fn(),
  } satisfies Phones;
  const events: Array<[number, PhoneViewEvent]> = [];
  const screens = new PhoneScreens(phones, (owner, event) => events.push([owner, event]));
  const states = (viewId: string) =>
    events.flatMap(([, event]) =>
      event.viewId === viewId && event.type === "status" ? [event.status.state] : [],
    );
  const open = (
    owner: number,
    viewId: string,
    deviceId = devices[0]?.id ?? PHONE.id,
    start = false,
  ) => screens.open(owner, { viewId, deviceId, start, side: 1000 });
  const running = () => streams.filter((stream) => !stream.stopped).length;
  return { list, phones, screens, streams, events, states, open, running };
}

describe("phone screens", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows a phone that is on, to the window that asked", async () => {
    const { open, streams, events, states, screens } = setup();
    open(7, "a");
    await settle();
    expect(streams[0].request).toEqual({ side: 1000, wake: true });
    streams[0].listener.frame({ id: 1, ...JPEG });
    streams[0].listener.frame({ id: 2, ...JPEG });
    expect(states("a")).toEqual(["connecting", "live"]);
    expect(events.filter(([owner, event]) => owner === 7 && event.type === "frame")).toHaveLength(
      2,
    );
    screens.drawn(7, "a", 2, false);
    expect(streams[0].stream.drawn).toHaveBeenCalledWith(2, false);
  });

  it("keeps one view for each window, and lets no other window use it", async () => {
    const { open, streams, screens, running } = setup();
    open(1, "a");
    open(2, "b");
    await settle();
    expect(running()).toBe(2);
    open(1, "c");
    await settle();
    expect(streams[0].stopped).toBe(true);
    expect(running()).toBe(2);
    const home = { kind: "button", button: "home" } as const;
    await expect(screens.input(2, "c", home)).rejects.toThrow("no longer open");
    await expect(screens.input(1, "a", home)).rejects.toThrow("no longer open");
    await expect(screens.picture(2, "c")).rejects.toThrow("no longer open");
    await expect(screens.turnOff(3, "c")).rejects.toThrow("no longer open");
    screens.drawn(2, "c", 1, true);
    screens.close(2, "c");
    expect(running()).toBe(2);
    screens.close(1, "c");
    screens.closeWindow(2);
    expect(running()).toBe(0);
  });

  it("stops a stream that was still opening when its view closed", async () => {
    const { open, screens, streams, running, events } = setup();
    open(1, "a");
    screens.closeWindow(1);
    await settle();
    expect(running()).toBe(0);
    open(1, "b");
    await vi.waitFor(() => expect(streams.length).toBeGreaterThan(0));
    screens.closeWindow(1);
    await settle();
    expect(running()).toBe(0);
    streams.at(-1)!.listener.frame({ id: 1, ...JPEG });
    expect(events.some(([, event]) => event.type === "frame")).toBe(false);
  });

  it("has no process for a hidden window, and shows the phone again after", async () => {
    const { open, screens, streams, running, states } = setup();
    open(1, "a");
    await settle();
    streams[0].listener.frame({ id: 1, ...JPEG });
    screens.show(1, "a", false);
    expect(running()).toBe(0);
    screens.show(1, "a", true, 1400);
    await settle();
    expect(running()).toBe(1);
    // It was shown before, so a phone that sleeps is left asleep.
    expect(streams[1].request).toEqual({ side: 1400, wake: false });
    expect(states("a")).toEqual(["connecting", "live"]);
    screens.show(1, "a", true, 900);
    expect(streams[1].stream.resize).toHaveBeenCalledWith(900);
  });

  it("starts a phone that is off only when asked to", async () => {
    const { open, phones, states, streams } = setup([device({ state: "off" })]);
    open(1, "a");
    await settle();
    expect(states("a")).toEqual(["connecting", "off"]);
    expect(phones.start).not.toHaveBeenCalled();
    open(1, "b", undefined, true);
    await settle();
    expect(phones.start).toHaveBeenCalledOnce();
    expect(states("b")).toEqual(["connecting", "starting", "connecting"]);
    expect(streams[0].device.state).toBe("on");
  });

  it("says why a phone did not start, and stops waiting when the view closes", async () => {
    const { open, phones, events, screens } = setup([device({ state: "off" })]);
    phones.start.mockRejectedValueOnce(new Error("Not enough disk space"));
    open(1, "a", undefined, true);
    await settle();
    expect(events.at(-1)?.[1]).toMatchObject({
      status: { state: "failed", reason: "start", detail: "Not enough disk space" },
    });
    let signal: AbortSignal | undefined;
    phones.start.mockImplementationOnce((_device, given) => {
      signal = given;
      return new Promise(() => {});
    });
    open(1, "b", undefined, true);
    await settle();
    screens.closeWindow(1);
    expect(signal?.aborted).toBe(true);
  });

  it("waits for a phone that is unplugged or not allowed, and goes on by itself", async () => {
    const { list, open, states, streams, screens, phones } = setup([]);
    open(1, "a");
    await settle();
    list.devices = [{ ...PHONE, state: "unauthorized" }];
    await vi.advanceTimersByTimeAsync(2_000);
    await vi.advanceTimersByTimeAsync(2_000);
    list.devices = [PHONE];
    await vi.advanceTimersByTimeAsync(2_000);
    streams[0].listener.frame({ id: 1, ...JPEG });
    expect(states("a")).toEqual(["connecting", "unplugged", "unauthorized", "connecting", "live"]);
    list.devices = [];
    streams[0].listener.ended({ kind: "lost" });
    await settle();
    expect(states("a").at(-1)).toBe("unplugged");
    screens.show(1, "a", false);
    const asked = phones.list.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(phones.list).toHaveBeenCalledTimes(asked);
  });

  it("connects again after a break, but not forever", async () => {
    const { open, streams, states, events } = setup();
    open(1, "a");
    for (let i = 0; i < 4; i += 1) {
      await settle();
      streams[i].listener.ended({ kind: "failed", reason: "viewer", detail: "It crashed." });
    }
    await settle();
    expect(streams).toHaveLength(4);
    expect(states("a").at(-1)).toBe("failed");
    expect(events.at(-1)?.[1]).toMatchObject({
      status: { reason: "viewer", detail: "It crashed." },
    });
  });

  it("does not try again with an Xcode it can't use, or a phone that was turned off", async () => {
    const { open, streams, states } = setup();
    open(1, "a");
    await settle();
    streams[0].listener.ended({ kind: "failed", reason: "unsupported_xcode" });
    open(2, "b");
    await settle();
    streams[1].listener.ended({ kind: "off" });
    await settle();
    expect([states("a").at(-1), states("b").at(-1)]).toEqual(["failed", "off"]);
    expect(streams).toHaveLength(2);
  });

  it("turns off virtual phones, never a real one", async () => {
    const { open, phones, screens, states, running, list } = setup();
    open(1, "a");
    await settle();
    await screens.turnOff(1, "a");
    expect(phones.turnOff).toHaveBeenCalledWith(
      expect.objectContaining({ id: "emulator:Pixel_9" }),
    );
    expect(states("a").slice(-2)).toEqual(["stopping", "off"]);
    expect(running()).toBe(0);
    list.devices = [PHONE];
    open(1, "b", PHONE.id);
    await settle();
    await expect(screens.turnOff(1, "b")).rejects.toThrow("only simulators and emulators");
    expect(phones.turnOff).toHaveBeenCalledOnce();
  });

  it("gives a full picture under the phone's name, and none while nothing shows", async () => {
    const { open, screens, streams } = setup();
    open(1, "a");
    await settle();
    await expect(screens.picture(1, "a")).rejects.toThrow("no picture right now");
    streams[0].listener.frame({ id: 1, ...JPEG });
    expect(await screens.picture(1, "a")).toEqual({
      name: "Pixel 9",
      imageBase64: Buffer.from("png").toString("base64"),
    });
  });

  it("leaves nothing running when CoWork quits", async () => {
    const { open, screens, running, phones } = setup();
    open(1, "a");
    open(2, "b");
    await settle();
    screens.quit();
    expect(running()).toBe(0);
    expect(phones.quit).toHaveBeenCalledOnce();
  });
});
