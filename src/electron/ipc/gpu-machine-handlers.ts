/**
 * Settings > Integrations > GPU Machines. The window can add, change and remove machines, ask for
 * a connection check, and trust a host key; it never receives key material. Trusting is limited
 * to the key the last check of that machine really read, so the window cannot supply its own.
 * The task view also reads and stops jobs here; it cannot start one.
 */
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from "electron";
import { z } from "zod";
import {
  GPU_MACHINE_IPC_CHANNELS,
  isGpuJobId,
  type GpuJobReport,
  type GpuJobUpdate,
  type GpuMachine,
  type GpuMachineCheckResult,
} from "../../shared/gpu-machines";
import type { SSHHostKeyScanResult, TaskEvent } from "../../shared/types";
import { readJobStatus, readMachineStatus, stopJob } from "../gpu-machines/remote";
import { GpuMachineSettingsManager } from "../gpu-machines/settings";
import {
  GpuMachineSshError,
  runRemote,
  scanMachineHostKey,
  type RemoteRunner,
} from "../gpu-machines/ssh";
import { redactShellOutput } from "../agent/tools/shell-tools";
import { RATE_LIMIT_CONFIGS, rateLimiter } from "../utils/rate-limiter";
import { validateInput } from "../utils/validation";

const idSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
// What each field may hold is decided once, by describeGpuMachineError when it is saved.
const machineSchema = z
  .object({
    id: idSchema.optional(),
    name: z.string().max(200),
    host: z.string().max(300),
    user: z.string().max(200).optional(),
    port: z.number().optional(),
    identityFile: z.string().max(2_000).optional(),
    hourlyUsd: z.number().optional(),
    baseFolder: z.string().max(1_000).optional(),
  })
  .strict();
const jobSchema = z
  .object({ taskId: idSchema, jobId: z.string().refine(isGpuJobId, "Unknown job") })
  .strict();
const trustSchema = z.object({ id: idSchema, fingerprint: z.string().max(200) }).strict();

export interface GpuMachineIpcDeps {
  getMainWindow: () => BrowserWindow | null;
  run?: RemoteRunner;
  scanHostKey?: (machine: GpuMachine) => Promise<SSHHostKeyScanResult>;
  /** The task's own `gpu_job_updated` events, oldest first. */
  listJobEvents: (taskId: string) => TaskEvent[];
  logJobUpdate: (taskId: string, update: GpuJobUpdate) => void;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function setupGpuMachineHandlers(deps: GpuMachineIpcDeps): void {
  const run = deps.run ?? runRemote;
  const scan = deps.scanHostKey ?? scanMachineHostKey;
  /** The key each machine presented at its last check, waiting for the person's decision. */
  const reviewed = new Map<string, { address: string; key: SSHHostKeyScanResult }>();
  const addressOf = (machine: GpuMachine) => `${machine.host}:${machine.port ?? ""}`;

  const handle = <T>(
    channel: string,
    rate: (typeof RATE_LIMIT_CONFIGS)[keyof typeof RATE_LIMIT_CONFIGS],
    action: (raw: unknown) => T | Promise<T>,
  ) => {
    rateLimiter.configure(channel, rate);
    ipcMain.handle(channel, async (event: IpcMainInvokeEvent, raw: unknown) => {
      const window = deps.getMainWindow();
      if (
        !window ||
        window.isDestroyed() ||
        window.webContents !== event.sender ||
        event.senderFrame !== window.webContents.mainFrame
      ) {
        throw new Error("GPU machines can only be changed in the main window.");
      }
      if (!rateLimiter.check(channel)) throw new Error("Rate limit exceeded. Try again shortly.");
      return action(raw);
    });
  };

  const requireMachine = (raw: unknown): GpuMachine => {
    const machine = GpuMachineSettingsManager.get(validateInput(idSchema, raw, "machine"));
    if (!machine) throw new Error("That GPU machine is no longer in the list.");
    return machine;
  };

  const check = async (machine: GpuMachine): Promise<GpuMachineCheckResult> => {
    reviewed.delete(machine.id);
    try {
      return { ok: true, status: await readMachineStatus(run, machine) };
    } catch (error) {
      const issue = error instanceof GpuMachineSshError ? error.hostKeyIssue : undefined;
      if (!issue) return { ok: false, error: errorText(error) };
      try {
        const key = await scan(machine);
        reviewed.set(machine.id, { address: addressOf(machine), key });
        return {
          ok: false,
          hostKeyReview: { issue, keyType: key.keyType, fingerprint: key.fingerprint },
        };
      } catch (scanError) {
        return { ok: false, error: errorText(scanError), hostKeyReview: { issue } };
      }
    }
  };

  /** The job and its machine as the task logged them: the window can only name its task's jobs. */
  const requireJob = (raw: unknown) => {
    const { taskId, jobId } = validateInput(jobSchema, raw, "GPU job");
    const logged = deps
      .listJobEvents(taskId)
      .map((event) => event.payload as GpuJobUpdate)
      .filter((update) => update.job_id === jobId)
      .at(-1);
    if (!logged) throw new Error("This task has no such GPU job.");
    return { taskId, jobId, logged, machine: requireMachine(logged.machine_id) };
  };

  const reportJob = async ({
    taskId,
    jobId,
    logged,
    machine,
  }: ReturnType<typeof requireJob>): Promise<GpuJobReport> => {
    const status = await readJobStatus(run, machine, jobId, { logBytes: 2_000 });
    const lastLine = redactShellOutput(status.log)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1)
      ?.slice(0, 200);
    if (status.state !== logged.state && status.state !== "missing") {
      deps.logJobUpdate(taskId, {
        ...logged,
        state: status.state,
        ...(status.elapsedSeconds === undefined ? {} : { elapsed_seconds: status.elapsedSeconds }),
      });
    }
    return {
      state: status.state,
      ...(status.elapsedSeconds === undefined ? {} : { elapsedSeconds: status.elapsedSeconds }),
      ...(lastLine ? { lastLine } : {}),
    };
  };

  handle(GPU_MACHINE_IPC_CHANNELS.TASK_JOB_EVENTS, RATE_LIMIT_CONFIGS.standard, (raw) =>
    deps.listJobEvents(validateInput(idSchema, raw, "task")),
  );
  handle(GPU_MACHINE_IPC_CHANNELS.JOB_STATUS, RATE_LIMIT_CONFIGS.frequent, (raw) =>
    reportJob(requireJob(raw)),
  );
  handle(GPU_MACHINE_IPC_CHANNELS.JOB_STOP, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const job = requireJob(raw);
    await stopJob(run, job.machine, job.jobId);
    return reportJob(job);
  });
  handle(GPU_MACHINE_IPC_CHANNELS.LIST, RATE_LIMIT_CONFIGS.standard, () =>
    GpuMachineSettingsManager.list(),
  );
  handle(GPU_MACHINE_IPC_CHANNELS.SAVE, RATE_LIMIT_CONFIGS.standard, (raw) => {
    GpuMachineSettingsManager.save(validateInput(machineSchema, raw, "GPU machine"));
    return GpuMachineSettingsManager.list();
  });
  handle(GPU_MACHINE_IPC_CHANNELS.REMOVE, RATE_LIMIT_CONFIGS.standard, (raw) => {
    const id = validateInput(idSchema, raw, "machine");
    GpuMachineSettingsManager.remove(id);
    reviewed.delete(id);
    return GpuMachineSettingsManager.list();
  });
  handle(GPU_MACHINE_IPC_CHANNELS.CHECK, RATE_LIMIT_CONFIGS.standard, (raw) =>
    check(requireMachine(raw)),
  );
  handle(GPU_MACHINE_IPC_CHANNELS.TRUST_HOST_KEY, RATE_LIMIT_CONFIGS.standard, async (raw) => {
    const { id, fingerprint } = validateInput(trustSchema, raw, "host key");
    const machine = requireMachine(id);
    const review = reviewed.get(id);
    if (
      !review ||
      review.key.fingerprint !== fingerprint ||
      review.address !== addressOf(machine)
    ) {
      throw new Error("Check the connection again before trusting this key.");
    }
    GpuMachineSettingsManager.trustHostKey(id, review.key.publicKey);
    return check(requireMachine(id));
  });
}
