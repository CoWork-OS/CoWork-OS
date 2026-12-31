import { Readable } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../../shared/gpu-machines";
import { GpuMachineSshError, type RemoteRunner } from "../../../gpu-machines/ssh";
import { isSampleBusy, MachineTelemetry, SampleReader, type MachineSample } from "../telemetry";
import { LocalMachine, machine } from "./local-machine";

const MINUTE = 60_000;
const card = (load: string, index = 0) => `gpu=${index}, RTX A6000, 48000, 100, ${load}, 41, 80.5`;
const sample = (cards: string[], extra: string[] = []) =>
  [...extra, "jobs=0", `cards=${cards.length ? "read" : "none"}`, ...cards, "sample=end", ""].join(
    "\n",
  );

function read(text: string): MachineSample[] {
  const reader = new SampleReader();
  return text.split("\n").flatMap((line) => reader.line(line) ?? []);
}

describe("a sample", () => {
  it("keeps what a card does not report as unknown", () => {
    const [found] = read(
      sample(["gpu=0, GH200 480GB, [N/A], [N/A], [N/A], [Not Supported], [N/A]", card("97", 1)]),
    );
    expect(found.gpus).toEqual([
      {
        index: 0,
        name: "GH200 480GB",
        memoryTotalMb: 0,
        memoryUsedMb: 0,
        utilization: null,
        temperatureC: null,
        powerW: null,
      },
      {
        index: 1,
        name: "RTX A6000",
        memoryTotalMb: 48000,
        memoryUsedMb: 100,
        utilization: 97,
        temperatureC: 41,
        powerW: 80.5,
      },
    ]);
  });

  it("calls a container without a counter of its own neither busy nor idle", () => {
    const card = { index: 0, name: "L4", memoryTotalMb: 1, memoryUsedMb: 0, utilization: 0 };
    const sample = { jobs: 0, tools: [], gpus: [{ ...card, temperatureC: null, powerW: null }] };
    expect(isSampleBusy(sample)).toBe(false);
    expect(isSampleBusy({ ...sample, loadUnknown: true })).toBeNull();
  });

  it("says busy or idle only from real readings", () => {
    const busy = (cards: string[], extra: string[] = []) =>
      isSampleBusy(read(sample(cards, extra))[0]);
    expect(busy([card("0"), card("3", 1)])).toBe(false);
    expect(busy([card("0"), card("60", 1)])).toBe(true);
    expect(busy([card("0"), card("[N/A]", 1)])).toBeNull();
    expect(busy([])).toBeNull();
    expect(busy([card("0")], ["cpus=16", "load=12.4"])).toBe(true);
    expect(isSampleBusy(read("jobs=0\ncards=failed\nsample=end")[0])).toBeNull();
    expect(isSampleBusy(read(sample([card("0")]).replace("jobs=0", "jobs=2"))[0])).toBe(true);
  });
});

describe("the sample script", () => {
  let box: LocalMachine;
  beforeEach(() => {
    box = new LocalMachine();
  });
  afterEach(() => box.remove());

  const telemetryOf = () =>
    new MachineTelemetry({
      run: box.run,
      scanHostKey: vi.fn(),
      listMachines: () => [machine],
      trustHostKey: vi.fn(),
      now: Date.now,
      mattersNow: () => false,
      hasOpenJobs: () => false,
      onChange: () => undefined,
    });

  it("reads cards, disk, tools and running jobs", async () => {
    box.tool("nvidia-smi", 'echo "0, NVIDIA L40S, 46068, 512, 88, [N/A], 211.42"');
    box.tool("blender", "exit 0");
    box.write("home/.cowork/jobs/a-render-000001/pid", String(process.pid));
    box.write("home/.cowork/jobs/a-old-000002/pid", String(process.pid));
    box.write("home/.cowork/jobs/a-old-000002/exit", "0");
    if (process.platform === "linux") {
      const boot = await import("fs").then((fs) =>
        fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8"),
      );
      box.write("home/.cowork/jobs/a-render-000001/boot", boot);
    }
    const telemetry = telemetryOf();
    await telemetry.check(machine);
    const view = telemetry.view(machine);
    expect(view.reachable).toBe("yes");
    expect(view.gpus).toEqual([
      {
        index: 0,
        name: "NVIDIA L40S",
        memoryTotalMb: 46068,
        memoryUsedMb: 512,
        utilization: 88,
        temperatureC: null,
        powerW: 211.42,
      },
    ]);
    expect(view.jobs).toBe(1);
    expect(view.diskFreeGb).toBeGreaterThan(0);
    expect(view.tools).toContain("blender");
    expect(view.history).toEqual([88]);
  });

  it("never reports an idle machine when the driver fails", async () => {
    box.tool("nvidia-smi", "echo 'Driver/library version mismatch'; exit 18");
    const telemetry = telemetryOf();
    await telemetry.check(machine);
    expect(telemetry.view(machine)).toMatchObject({ reachable: "yes", gpus: [], history: [null] });
    // The sample also reads the real host CPU load. A busy runner is doing work.
    expect(telemetry.idleAt(machine.id)).toBeUndefined();
  });
});

describe("watching", () => {
  let now: number;
  let machines: GpuMachine[];
  let matters: boolean;
  let answer: () => string | Error;
  const calls: Array<{ command: string; signal?: AbortSignal }> = [];
  const scan = vi.fn();
  const trust = vi.fn();
  const changes: boolean[] = [];
  let telemetry: MachineTelemetry;
  /** Streams stay open until they are cancelled; a short reading ends by itself. */
  const run: RemoteRunner = async (_machine, command, options) => {
    calls.push({ command, signal: options.signal });
    const text = answer();
    if (text instanceof Error) throw text;
    const streaming = command.includes("'5' '720'");
    const source = new Readable({ read() {} });
    source.push(text);
    if (!streaming) source.push(null);
    options.signal?.addEventListener("abort", () => source.push(null));
    await options.onStdout?.(source);
    if (options.signal?.aborted) throw new GpuMachineSshError("Cancelled.");
    return { exitCode: 0, stdout: "", stderr: "", truncated: false };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  const tick = async (ms = 0) => {
    now += ms;
    telemetry.tick();
    await settle();
  };

  beforeEach(() => {
    now = 1_000_000;
    machines = [{ ...machine, hourlyUsd: 2 }];
    matters = true;
    answer = () => sample([card("0")]);
    calls.length = 0;
    changes.length = 0;
    scan.mockReset();
    trust.mockReset();
    telemetry = new MachineTelemetry({
      run,
      scanHostKey: scan,
      listMachines: () => machines,
      trustHostKey: trust,
      now: () => now,
      mattersNow: () => matters,
      hasOpenJobs: () => false,
      onChange: (important) => changes.push(important),
    });
  });
  afterEach(() => telemetry.close());

  it("asks once a minute without a page, and nothing of machines that do not matter", async () => {
    await tick();
    await tick(5_000);
    expect(calls).toHaveLength(1);
    await tick(MINUTE);
    expect(calls).toHaveLength(2);
    matters = false;
    await tick(MINUTE);
    expect(calls).toHaveLength(2);
  });

  it("keeps one connection open while a page is open, and closes it after", async () => {
    telemetry.setWatched(true);
    await settle();
    await tick(5_000);
    expect(calls).toHaveLength(1);
    telemetry.setWatched(false);
    expect(calls[0].signal?.aborted).toBe(true);
  });

  it("goes live when a project opens just after a background machine reading", async () => {
    await tick();
    expect(telemetry.view(machine).gpus[0].utilization).toBe(0);
    answer = () => sample([card("94")]);
    telemetry.setWatched(true);
    await settle();
    expect(telemetry.view(machine).gpus[0].utilization).toBe(94);
    await tick(5_000);
    expect(calls).toHaveLength(2);
    expect(calls[1].command).toContain("'5' '720'");
  });

  it("keeps the retry delay when a project opens after a failed reading", async () => {
    answer = () => new GpuMachineSshError("Could not reach Box.");
    await tick();
    telemetry.setWatched(true);
    await tick(5_000);
    expect(calls).toHaveLength(1);
    answer = () => sample([card("42")]);
    await tick(11_000);
    expect(calls).toHaveLength(2);
    expect(telemetry.view(machine).gpus[0].utilization).toBe(42);
  });

  it("opens a silent stream again", async () => {
    telemetry.setWatched(true);
    await settle();
    await tick(46_000);
    expect(calls[0].signal?.aborted).toBe(true);
    await tick(16_000);
    expect(calls).toHaveLength(2);
    expect(telemetry.view(machines[0]).reachable).toBe("yes");
  });

  it("distinguishes unknown GPU readings from CPU work when the driver fails", async () => {
    answer = () => "cpus=4\nload=0\njobs=0\ncards=failed\nsample=end\n";
    await tick();
    expect(telemetry.view(machine).reachable).toBe("yes");
    expect(telemetry.lastBusyAt(machine.id)).toBeUndefined();
    expect(telemetry.idleAt(machine.id)).toBeUndefined();
    answer = () => "cpus=4\nload=3\njobs=0\ncards=failed\nsample=end\n";
    await tick(MINUTE);
    expect(telemetry.lastBusyAt(machine.id)).toBe(now);
    expect(telemetry.idleAt(machine.id)).toBeUndefined();
  });

  it("calls a machine idle after ten quiet minutes in a row", async () => {
    const idle = () => telemetry.view(machines[0]).idleSince;
    const from = now;
    await tick();
    for (let i = 0; i < 9; i++) await tick(MINUTE);
    expect(idle()).toBeUndefined();
    await tick(MINUTE);
    expect(idle()).toBe(from);
    answer = () => sample([card("90")]);
    await tick(MINUTE);
    expect(idle()).toBeUndefined();
    expect(telemetry.lastBusyAt("m1")).toBe(now);
  });

  it("does not count a gap in the readings as quiet time", async () => {
    await tick();
    await tick(11 * MINUTE);
    expect(telemetry.view(machines[0]).idleSince).toBeUndefined();
  });

  it("never calls a machine idle whose cards report no load", async () => {
    answer = () => sample([card("[N/A]")]);
    for (let i = 0; i < 15; i++) await tick(MINUTE);
    expect(telemetry.view(machines[0]).idleSince).toBeUndefined();
  });

  it("asks a machine that does not answer less and less often, and shows no old load", async () => {
    await tick();
    answer = () => new GpuMachineSshError("Could not reach Box.");
    await tick(MINUTE);
    expect(telemetry.view(machines[0]).reachable).toBe("yes"); // one lost connection
    await tick(16_000);
    const view = telemetry.view(machines[0]);
    expect(view).toMatchObject({ reachable: "no", error: "Could not reach Box." });
    expect(view.gpus[0].utilization).toBeNull();
    expect(view.history).toEqual([0, null, null]);
    const before = calls.length;
    for (let i = 0; i < 60; i++) await tick(MINUTE);
    expect(calls.length - before).toBeLessThanOrEqual(14);
    answer = () => sample([card("7")]);
    await telemetry.check(machines[0]);
    expect(telemetry.view(machines[0])).toMatchObject({ reachable: "yes", error: undefined });
  });

  it("trusts only the key it read itself", async () => {
    answer = () => new GpuMachineSshError("Not trusted.", "changed");
    scan.mockResolvedValue({
      keyType: "ssh-ed25519",
      publicKey: "ssh-ed25519 K",
      fingerprint: "F",
    });
    await telemetry.check(machines[0]);
    expect(telemetry.view(machines[0])).toMatchObject({
      reachable: "needs_trust",
      hostKeyReview: { issue: "changed", fingerprint: "F" },
    });
    await expect(telemetry.trust(machines[0], "other")).rejects.toThrow("Check the connection");
    expect(trust).not.toHaveBeenCalled();
    trust.mockImplementation((_id, hostKey) => {
      machines = [{ ...machines[0], hostKey }];
      answer = () => sample([card("0")]);
    });
    await telemetry.trust(machines[0], "F");
    expect(trust).toHaveBeenCalledWith("m1", "ssh-ed25519 K");
    expect(telemetry.view(machines[0]).reachable).toBe("yes");
  });

  it("forgets what it knew when the machine's address changes", async () => {
    await tick();
    machines = [{ ...machines[0], host: "other" }];
    expect(telemetry.view(machines[0])).toMatchObject({ reachable: "unknown", gpus: [] });
  });
});
