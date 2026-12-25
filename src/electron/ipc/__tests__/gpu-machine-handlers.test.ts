import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GpuMachine } from "../../../shared/gpu-machines";

const { registered, store } = vi.hoisted(() => ({
  registered: new Map<string, (event: unknown, raw?: unknown) => Promise<Any>>(),
  store: { machines: [] as Any[] },
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn((channel, handler) => registered.set(channel, handler)) },
}));
vi.mock("../../gpu-machines/settings", () => ({
  GpuMachineSettingsManager: {
    list: () => store.machines,
    get: (id: string) => store.machines.find((machine) => machine.id === id),
    save: vi.fn((machine: Any) => store.machines.push({ id: "new", ...machine })),
    remove: vi.fn((id: string) => {
      store.machines = store.machines.filter((machine) => machine.id !== id);
    }),
    trustHostKey: vi.fn((id: string, hostKey: string) => {
      const machine = store.machines.find((entry) => entry.id === id);
      machine.hostKey = hostKey;
    }),
  },
}));

import { GPU_MACHINE_IPC_CHANNELS as CHANNELS } from "../../../shared/gpu-machines";
import { GpuMachineSettingsManager } from "../../gpu-machines/settings";
import { GpuMachineSshError } from "../../gpu-machines/ssh";
import { setupGpuMachineHandlers } from "../gpu-machine-handlers";

const mainFrame = {};
const webContents = { mainFrame };
const fromMainWindow = { sender: webContents, senderFrame: mainFrame };
const machine: GpuMachine = { id: "m1", name: "Lambda A10", host: "203.0.113.5" };
const JOB = "4f2a99c1-render-9b1c2d";

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: "", truncated: false });
const run = vi.fn();
const scanHostKey = vi.fn(async () => ({
  keyType: "ssh-ed25519",
  fingerprint: "SHA256:shown",
  publicKey: "ssh-ed25519 AAAA",
}));
const logJobUpdate = vi.fn();
const jobEvents: Record<string, Any[]> = {
  t1: [{ payload: { job_id: JOB, machine_id: "m1", machine: "Lambda A10", state: "running" } }],
};

const call = (channel: string, raw?: unknown, event: unknown = fromMainWindow) =>
  registered.get(channel)!(event, raw);

beforeEach(() => {
  vi.clearAllMocks();
  run.mockReset();
  store.machines = [{ ...machine }];
  setupGpuMachineHandlers({
    getMainWindow: () => ({ isDestroyed: () => false, webContents }) as Any,
    run,
    scanHostKey: scanHostKey as Any,
    listJobEvents: (taskId) => jobEvents[taskId] ?? [],
    logJobUpdate,
  });
});

describe("GPU machine IPC", () => {
  it("answers only the main frame of the main window", async () => {
    for (const event of [
      { sender: {}, senderFrame: mainFrame },
      { sender: webContents, senderFrame: {} },
    ]) {
      await expect(call(CHANNELS.LIST, undefined, event)).rejects.toThrow("main window");
    }
    await expect(call(CHANNELS.LIST)).resolves.toHaveLength(1);
  });

  it("refuses a machine with fields it does not know, such as a host key", async () => {
    await expect(
      call(CHANNELS.SAVE, { name: "x", host: "h", hostKey: "ssh-ed25519 AAAA" }),
    ).rejects.toThrow();
    expect(GpuMachineSettingsManager.save).not.toHaveBeenCalled();
  });

  it("trusts only the key its own last check read", async () => {
    const trust = (fingerprint: string) => call(CHANNELS.TRUST_HOST_KEY, { id: "m1", fingerprint });
    await expect(trust("SHA256:shown")).rejects.toThrow("Check the connection again");

    run.mockRejectedValue(new GpuMachineSshError("The host key is unknown.", "unknown"));
    await expect(call(CHANNELS.CHECK, "m1")).resolves.toMatchObject({
      ok: false,
      hostKeyReview: { issue: "unknown", fingerprint: "SHA256:shown" },
    });
    await expect(trust("SHA256:other")).rejects.toThrow("Check the connection again");
    expect(GpuMachineSettingsManager.trustHostKey).not.toHaveBeenCalled();

    // The entry was changed to another address after the check.
    store.machines[0].host = "203.0.113.9";
    await expect(trust("SHA256:shown")).rejects.toThrow("Check the connection again");

    store.machines[0].host = machine.host;
    run.mockResolvedValue(ok("cpus=8\n"));
    await expect(trust("SHA256:shown")).resolves.toMatchObject({ ok: true });
    expect(GpuMachineSettingsManager.trustHostKey).toHaveBeenCalledWith("m1", "ssh-ed25519 AAAA");
  });

  it("reads and stops only jobs the named task started", async () => {
    for (const channel of [CHANNELS.JOB_STATUS, CHANNELS.JOB_STOP]) {
      await expect(call(channel, { taskId: "t2", jobId: JOB })).rejects.toThrow("no such GPU job");
      await expect(call(channel, { taskId: "t1", jobId: "4f2a99c1-other-9b1c2d" })).rejects.toThrow(
        "no such GPU job",
      );
      await expect(call(channel, { taskId: "t1", jobId: "$(id)" })).rejects.toThrow();
    }
    expect(run).not.toHaveBeenCalled();
  });
});
