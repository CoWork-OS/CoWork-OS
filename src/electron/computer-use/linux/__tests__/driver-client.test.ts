import { EventEmitter } from "events";
import { PassThrough } from "stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LinuxDriverClient, driverEnvironment, requestTimeoutMs } from "../driver-client";

type Any = any; // oxlint-disable-line typescript-eslint/no-explicit-any

/** A stand-in driver: answers by tool name, or never when there is no answer for it. */
function makeDriver(answers: Record<string, Any> = {}) {
  const child: Any = new EventEmitter();
  Object.assign(child, {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
  });
  const seen: Any[] = [];
  child.stdin.on("data", (chunk: Buffer) => {
    for (const line of chunk.toString().split("\n").filter(Boolean)) {
      const message = JSON.parse(line);
      seen.push(message);
      const name = message.method === "tools/call" ? message.params.name : message.method;
      const answer = name === "initialize" ? {} : answers[name];
      if (message.id !== undefined && answer)
        child.stdout.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: answer })}\n`,
        );
    }
  });
  child.stdin.on("finish", () => (child.inputClosed = true));
  const spawn = vi.fn(() => child);
  const client = new LinuxDriverClient(async () => "/driver", spawn as Any);
  return { child, client, seen, spawn };
}

afterEach(() => vi.useRealTimers());

describe("LinuxDriverClient", () => {
  it("starts one driver without a socket, and passes answers and pictures on", async () => {
    const { client, spawn, seen } = makeDriver({
      list_windows: {
        structuredContent: { windows: [] },
        content: [
          { type: "text", text: "none" },
          { type: "image", data: "aaaa", mimeType: "image/png" },
        ],
      },
    });
    await Promise.all([client.start(), client.start()]);
    expect(spawn).toHaveBeenCalledTimes(1);
    const args = (spawn.mock.calls as Any)[0][1];
    expect(args).toContain("--direct");
    expect(args.join(" ")).not.toMatch(/port|socket|listen/);
    await expect(client.call("list_windows", { pid: 3 })).resolves.toEqual({
      isError: false,
      data: { windows: [] },
      text: "none",
      image: { data: "aaaa", mimeType: "image/png" },
    });
    expect(seen.at(-1).params).toEqual({ name: "list_windows", arguments: { pid: 3 } });
  });

  it("never starts the driver for a call", async () => {
    const { client, spawn } = makeDriver();
    await expect(client.call("click", {})).rejects.toMatchObject({ code: "computer_use_stopped" });
    expect(spawn).not.toHaveBeenCalled();
  });

  it("gives up the running call at once when stopped, and lets the driver release its keys", async () => {
    vi.useFakeTimers();
    const { client, child } = makeDriver();
    await client.start();
    const call = client.call("type_text", { text: "long" });
    const settled = expect(call).rejects.toMatchObject({ code: "computer_use_stopped" });
    client.stop();
    await settled;
    expect(client.isRunning()).toBe(false);
    expect(child.stdin.writableEnded).toBe(true);
    expect(child.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2_000);
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("ends the driver in the middle of a call that can be long", async () => {
    const { client, child } = makeDriver();
    await client.start();
    const settled = expect(
      client.call("type_text", { text: "very long" }, true),
    ).rejects.toMatchObject({ code: "computer_use_stopped" });
    client.stop();
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
    await settled;
  });

  it("says the outcome is unknown when the desktop doesn't answer", async () => {
    vi.useFakeTimers();
    const { client } = makeDriver();
    await client.start();
    const settled = expect(client.call("click", {})).rejects.toMatchObject({
      code: "outcome_unknown",
      message: expect.stringContaining("may or may not have happened"),
    });
    await vi.advanceTimersByTimeAsync(20_000);
    await settled;
    expect(client.isRunning()).toBe(false);
  });

  it("waits for long text for as long as the driver may type it", async () => {
    vi.useFakeTimers();
    const { client } = makeDriver();
    await client.start();
    const failed = vi.fn();
    // The driver allows itself 12 seconds and 40 ms for each character: 52 seconds here.
    void client.call("type_text", { text: "a".repeat(1_000) }, true).catch(failed);
    await vi.advanceTimersByTimeAsync(52_000);
    expect(failed).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: "outcome_unknown" }));
    // It also pauses each time the text changes between ASCII and other characters.
    expect(requestTimeoutMs({ text: "aä".repeat(500) })).toBeGreaterThan(12_000 + 40_000 + 100_000);
    expect(requestTimeoutMs({ text: "" })).toBe(20_000);
  });

  it("reports a driver that ends by itself", async () => {
    const { client, child } = makeDriver();
    await client.start();
    const call = client.call("click", {});
    child.emit("exit", 1, null);
    await expect(call).rejects.toMatchObject({ code: "driver_stopped" });
  });

  it("doesn't start a driver that was stopped while its file was being checked", async () => {
    let checked!: (path: string) => void;
    const spawn = vi.fn();
    const client = new LinuxDriverClient(
      () => new Promise((resolve) => (checked = resolve)),
      spawn as Any,
    );
    const start = client.start();
    client.stop();
    checked("/driver");
    await expect(start).rejects.toMatchObject({ code: "computer_use_stopped" });
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("driverEnvironment", () => {
  it("turns telemetry off and keeps keys and driver switches out", () => {
    const env = driverEnvironment({
      DISPLAY: ":0",
      PATH: "/home/ada/bin",
      OPENAI_API_KEY: "test-value",
      CUA_DRIVER_RS_TELEMETRY_ENABLED: "1",
      LD_PRELOAD: "/home/ada/x.so",
    });
    expect(env).toMatchObject({
      DISPLAY: ":0",
      DO_NOT_TRACK: "1",
      CUA_DRIVER_RS_TELEMETRY_ENABLED: "0",
      CUA_TELEMETRY_ENABLED: "0",
      CUA_DRIVER_DISABLE_UNRESTRICTED: "1",
    });
    expect(env.PATH).not.toContain("ada");
    expect(env).not.toHaveProperty("OPENAI_API_KEY");
    expect(env).not.toHaveProperty("LD_PRELOAD");
  });
});
