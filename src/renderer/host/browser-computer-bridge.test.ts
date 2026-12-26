import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComputerViewState } from "../../shared/computer-view";
import { COMPUTER_SCREEN_OPEN_EVENT, createBrowserComputerBridge } from "./browser-computer-bridge";

const frame = { dataUrl: "data:,", width: 1, height: 1, capturedAt: 5, surface: "own_desktop" };

describe("browser computer bridge", () => {
  const call = vi.fn();
  const create = () => {
    const bridge = createBrowserComputerBridge({ call: call as never, csrfToken: "csrf" });
    return {
      ...bridge,
      api: bridge.methods as unknown as {
        watchComputerView(id: string): Promise<ComputerViewState>;
        unwatchComputerView(id: string): Promise<void>;
        onComputerViewEvent(listener: (state: ComputerViewState) => void): () => void;
        openBotDesktop(id: string): Promise<unknown>;
      },
    };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    call.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("polls while a view is open, keeps the known picture and reports only changes", async () => {
    call.mockResolvedValueOnce({ state: { taskId: "t", status: "working", frame, updatedAt: 1 } });
    const { api, dispose } = create();
    const seen: ComputerViewState[] = [];
    api.onComputerViewEvent((state) => seen.push(state));
    expect((await api.watchComputerView("t")).frame).toEqual(frame);

    call.mockResolvedValue({
      state: { taskId: "t", status: "working", updatedAt: 2 },
      frameUnchanged: true,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(call).toHaveBeenLastCalledWith("getComputerView", ["t", 5]);
    expect(seen).toEqual([]);

    call.mockResolvedValue({
      state: { taskId: "t", status: "held", updatedAt: 3 },
      frameUnchanged: false,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(seen).toEqual([{ taskId: "t", status: "held", updatedAt: 3 }]);

    await api.unwatchComputerView("t");
    const calls = call.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(call).toHaveBeenCalledTimes(calls);
    dispose();
  });

  it("opens a screen as a socket on the host's own address", async () => {
    const events = new EventTarget();
    const sockets: Array<{ url: string; protocols: string[] }> = [];
    vi.stubGlobal("window", events);
    vi.stubGlobal("document", { baseURI: "https://host.example/cowork/app/" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ticket: "T" }))),
    );
    vi.stubGlobal(
      "WebSocket",
      class {
        constructor(url: URL, protocols: string[]) {
          sockets.push({ url: String(url), protocols });
        }
      },
    );
    call.mockResolvedValue({ screenId: "S", name: "Alpha", viewOnly: true, password: "p" });
    const { api } = create();
    let request: { taskId: string; connect: () => Promise<unknown> } | undefined;
    events.addEventListener(COMPUTER_SCREEN_OPEN_EVENT, (event) => {
      request = (event as CustomEvent).detail;
    });
    await api.openBotDesktop("t");
    expect(request?.taskId).toBe("t");
    expect(await request!.connect()).toMatchObject({ name: "Alpha", viewOnly: true });
    expect(sockets).toEqual([
      {
        url: "wss://host.example/cowork/api/web/v1/computer-screen",
        protocols: ["cowork-web-v1", "cowork-ticket.T", "cowork-screen.S"],
      },
    ]);
  });
});
