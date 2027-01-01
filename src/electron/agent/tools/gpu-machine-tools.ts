/**
 * Tools for the GPU machines the person added in Settings (Lambda, RunPod or any other computer
 * reached over SSH): run commands, copy files, and follow jobs that render or train for hours.
 *
 * The agent names a machine; it never sees or supplies an address, a key or an SSH option. The
 * registry asks the person once per task and machine before anything here connects
 * (src/electron/gpu-machines/consent.ts).
 */
import * as fs from "fs";
import * as path from "path";
import type { Workspace } from "../../../shared/types";
import {
  estimateGpuCostUsd,
  gpuJobName,
  isGpuJobId,
  MAX_GPU_RUN_SECONDS,
  type GpuJobState,
  type GpuJobUpdate,
  type GpuMachine,
  type GpuPreviewShown,
  type GpuToolName,
} from "../../../shared/gpu-machines";
import {
  findRootTaskId,
  hasGpuMachineConsent,
  requestGpuMachineConsent,
  type GpuConsentDaemon,
} from "../../gpu-machines/consent";
import { gpuJobWaitConditions, isGpuJobOver } from "../../gpu-machines/job-watcher";
import {
  createJobId,
  listJobIds,
  MAX_JOB_HOURS,
  MAX_LOG_BYTES,
  readJobStatus,
  readMachineStatus,
  runMachineCommand,
  startJob,
  stopJob,
  workFolderFor,
  type GpuJobStatus,
} from "../../gpu-machines/remote";
import { GpuMachineSettingsManager } from "../../gpu-machines/settings";
import {
  GpuMachineSshError,
  resolveSshAddress,
  runRemote,
  type RemoteRunner,
} from "../../gpu-machines/ssh";
import {
  assertRemotePath,
  downloadFromMachine,
  uploadToMachine,
} from "../../gpu-machines/transfer";
import { evaluateNetworkPolicy } from "../../security/network-policy";
import { getTaskRentals, type TaskRentals } from "../../studio/rentals/task-rentals";
import { createLogger } from "../../utils/logger";
import { isHeadlessMode } from "../../utils/runtime-mode";
import { canAnswerInlineApproval } from "../approval-policy";
import type { AgentDaemon } from "../daemon";
import { keepGpuPreviewImages, type GpuPreviewImage } from "../gpu-preview-images";
import type { LLMImageMimeType, LLMTool } from "../llm/types";
import { COWORK_TASK_TMP_ROOT } from "../workspace-private-paths";
import { downscaleImage } from "./image-utils";
import { rentalBudgetResult } from "./gpu-rental-results";
import { redactShellOutput } from "./shell-tools";

const log = createLogger("GpuMachineTools");

const DEFAULT_RUN_SECONDS = 120;
const DEFAULT_JOB_HOURS = 8;
const DEFAULT_LOG_BYTES = 4_000;
const MAX_OUTPUT_CHARS = 30_000;
/** Longest list of file names in a tool result. */
const MAX_LISTED_FILES = 50;
/** Files shown to the person as results of the task; a folder of frames is not a list of results. */
const MAX_SHOWN_RESULTS = 12;
/** registerArtifact reads the whole file into memory. */
const MAX_SHOWN_RESULT_BYTES = 512 * 1024 * 1024;

// A wait first watches the job itself, so a short job needs no pause of the whole task.
const INLINE_WAIT_MS = 90_000;
/** Without the event engine (some headless runs) a call has to wait itself, within one step. */
const INLINE_WAIT_WITHOUT_EVENTS_MS = 10 * 60_000;
const INLINE_POLL_MS = 5_000;

const PREVIEW_FOLDER = `${COWORK_TASK_TMP_ROOT}/gpu-previews`;
const MAX_PREVIEW_FILES = 6;
const MAX_PREVIEW_BYTES = 60 * 1024 * 1024;
/** Frames the model gets to see from one preview, and how large. */
const MAX_FRAMES_FOR_MODEL = 4;
const FRAME_SIZE_FOR_MODEL = 1024;
const MAX_FRAME_BYTES_FOR_MODEL = 4 * 1024 * 1024;

const RESULT_TYPES: Readonly<Record<string, string>> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".gif": "image/gif",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

type Input = Record<string, unknown>;

export interface GpuMachineToolDeps {
  run: RemoteRunner;
  /** Machines sessions rented, with their budgets; null where nothing can be rented. */
  rentals?: () => Pick<TaskRentals, "budgetOn" | "files"> | null;
  listMachines: () => GpuMachine[];
  resolveAddress: (machine: GpuMachine) => Promise<{ host: string }>;
  /** Resolves early when the signal aborts. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** The same network rules as for the web, applied to the address ssh would connect to. */
export async function assertMachineAllowed(input: {
  machine: GpuMachine;
  toolName: string;
  workspace: Workspace;
  daemon: Pick<AgentDaemon, "logEvent">;
  taskId: string;
  resolveAddress: GpuMachineToolDeps["resolveAddress"];
}): Promise<void> {
  const { machine, toolName, workspace } = input;
  const { host } = await input.resolveAddress(machine);
  const decision = evaluateNetworkPolicy({
    url: `ssh://${host.includes(":") ? `[${host}]` : host}`,
    toolName,
    networkEnabled: workspace.permissions?.network,
    accessNetworkMode: workspace.permissions?.accessNetworkMode,
    profileDomainRules: workspace.permissions?.accessDomainRules,
    hostChosenByPerson: true,
  });
  input.daemon.logEvent(input.taskId, "network_policy_decision", decision);
  if (decision.action !== "allow") {
    throw new Error(`Network access to ${machine.name} is not allowed: ${decision.reason}`);
  }
}

const defaultDeps: GpuMachineToolDeps = {
  run: runRemote,
  rentals: getTaskRentals,
  listMachines: () => GpuMachineSettingsManager.list(),
  resolveAddress: resolveSshAddress,
  sleep: (ms, signal) =>
    new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener("abort", done, { once: true });
      if (signal?.aborted) done();
    }),
};

function textInput(input: Input, key: string): string {
  const value = input[key];
  return typeof value === "string" ? value.trim() : "";
}

function numberInput(
  input: Input,
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = input[key];
  if (value === undefined || value === null || value === "") return fallback;
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) {
    throw new Error(`${key} must be a number from ${min} to ${max}.`);
  }
  return number;
}

function gpuInput(input: Input): number[] | undefined {
  if (input.gpus === undefined || input.gpus === null) return undefined;
  const gpus = Array.isArray(input.gpus) ? input.gpus.map(Number) : [];
  if (
    gpus.length === 0 ||
    gpus.length > 64 ||
    gpus.some((gpu) => !Number.isInteger(gpu) || gpu < 0 || gpu > 63)
  ) {
    throw new Error("gpus must be a list of GPU numbers from gpu_machines, such as [0, 1].");
  }
  return Array.from(new Set(gpus));
}

function jobInput(input: Input): string {
  const jobId = textInput(input, "job_id");
  if (!isGpuJobId(jobId)) throw new Error("job_id must be the id gpu_job_start returned.");
  return jobId;
}

/** The end of a long output: that is where errors and results are. */
function shownOutput(output: string): string {
  const clean = redactShellOutput(output);
  if (clean.length <= MAX_OUTPUT_CHARS) return clean;
  return `[Only the last ${MAX_OUTPUT_CHARS} characters are shown]\n${clean.slice(-MAX_OUTPUT_CHARS)}`;
}

const machineProperty = {
  machine: {
    type: "string",
    description: "Name of the machine from gpu_machines. Leave out when there is only one.",
  },
} as const;

const gpusProperty = {
  gpus: {
    type: "array",
    items: { type: "number" },
    description:
      "GPU numbers this may use, such as [0]. Give agents that work at the same time different GPUs.",
  },
} as const;

const jobIdProperty = {
  job_id: { type: "string", description: "The id gpu_job_start returned" },
} as const;

export class GpuMachineTools {
  private readonly reportedStates = new Map<string, GpuJobState>();

  constructor(
    private workspace: Workspace,
    private readonly daemon: AgentDaemon,
    private readonly taskId: string,
    private readonly deps: GpuMachineToolDeps = defaultDeps,
  ) {}

  setWorkspace(workspace: Workspace): void {
    this.workspace = workspace;
  }

  /** The tools are offered only once the person has added a machine. */
  static isConfigured(): boolean {
    return GpuMachineSettingsManager.list().length > 0;
  }

  static getToolDefinitions(): LLMTool[] {
    return [
      {
        name: "gpu_machines",
        description:
          "List the GPU machines the user added (Lambda, RunPod, a workstation: anything reached over SSH). Use " +
          "first when work needs a GPU or more power than this computer has, such as rendering, simulation or " +
          "training. With machine set, reports its GPUs, free disk, installed tools and this task's jobs. Only " +
          "the user can add a machine here or shut one down; gpu_rent, where it is offered, rents a new one.",
        input_schema: {
          type: "object",
          properties: {
            machine: { type: "string", description: "Name of one machine to look at more closely" },
          },
          required: [],
        },
      },
      {
        name: "gpu_run_command",
        description:
          "Run a bash command on a GPU machine and wait for it. Use for short work: installing packages, " +
          "compiling, rendering a test frame, looking at files. Use gpu_job_start for anything that can take " +
          "more than a few minutes. Runs in this task's own folder on the machine, which gpu_upload, " +
          "gpu_download and this task's sub-agents share.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            command: { type: "string", description: "The bash command or script to run" },
            timeout_seconds: {
              type: "number",
              description: `When to end it (1-${MAX_GPU_RUN_SECONDS}, default ${DEFAULT_RUN_SECONDS})`,
            },
            ...gpusProperty,
          },
          required: ["command"],
        },
      },
      {
        name: "gpu_upload",
        description:
          "Copy a file or folder from the workspace to this task's folder on a GPU machine. Use to send source " +
          "code, scenes, models or data. A folder's contents land directly in the destination. Key files, .env " +
          "files, .git and links are left out and listed.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            path: { type: "string", description: "Workspace file or folder to send" },
            to: {
              type: "string",
              description:
                "Destination folder inside the task's folder on the machine (default: the folder itself)",
            },
          },
          required: ["path"],
        },
      },
      {
        name: "gpu_download",
        description:
          "Copy a file or folder from this task's folder on a GPU machine to the workspace. Use to bring back " +
          "results: a rendered video, test frames, a trained model, logs. Download what the user needs, not " +
          "every frame, and do it before the machine is shut down or its budget ends it: its disk is usually lost.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            path: {
              type: "string",
              description:
                "File or folder inside the task's folder on the machine, e.g. out/video.mp4",
            },
            to: {
              type: "string",
              description: "Workspace folder to put it in (default: the workspace folder)",
            },
            overwrite: {
              type: "boolean",
              description: "Replace workspace files of the same name (default false)",
            },
          },
          required: ["path"],
        },
      },
      {
        name: "gpu_preview",
        description:
          "Show the user frames or a short clip from a GPU machine in the chat, also while a job runs, " +
          "and see the frames yourself. Use when the user asks how it looks, after the first good test " +
          "frame, once or twice in a long render, and to check frames there instead of " +
          "downloading them for analyze_image, which can ask the user first. Not after every frame, " +
          "and not for the final result: use gpu_download.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            paths: {
              type: "array",
              items: { type: "string" },
              description:
                `1-${MAX_PREVIEW_FILES} finished files inside the task's folder on the machine: PNG, JPEG, ` +
                "WebP or GIF frames, or MP4 or WebM clips. Convert other formats there first",
            },
          },
          required: ["paths"],
        },
      },
      {
        name: "gpu_job_start",
        description:
          "Start a long bash command on a GPU machine that keeps running after this call, even when CoWork OS " +
          "closes. Use for renders, simulations, training and long builds. Returns a job_id. The machine costs " +
          "money by the hour: try the command on something small with gpu_run_command first, set max_hours " +
          "close to what the job needs, and make it print progress.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            name: { type: "string", description: "Short name for the job, such as render-shot-3" },
            command: { type: "string", description: "The bash command or script to run" },
            max_hours: {
              type: "number",
              description: `End the job after this long (0.05-${MAX_JOB_HOURS}, default ${DEFAULT_JOB_HOURS})`,
            },
            ...gpusProperty,
          },
          required: ["name", "command"],
        },
      },
      {
        name: "gpu_job_status",
        description:
          "Check a job on a GPU machine once: whether it runs, how it ended, how long it took and the end of its " +
          "log. Use to read progress or an error. To wait for a job to end, use gpu_job_wait instead of " +
          "calling this again and again.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            ...jobIdProperty,
            log_bytes: {
              type: "number",
              description: `How much of the end of the log to return (100-${MAX_LOG_BYTES}, default ${DEFAULT_LOG_BYTES})`,
            },
          },
          required: ["job_id"],
        },
      },
      {
        name: "gpu_job_wait",
        description:
          "Wait for a job on a GPU machine to end, for minutes or days, without polling. Use after gpu_job_start " +
          "when the next step needs the result. A short job's result comes back directly. For a longer one the " +
          "status is waiting: finish your turn with a short note, and the task continues by itself when the " +
          "job ends.",
        input_schema: {
          type: "object",
          properties: {
            ...machineProperty,
            ...jobIdProperty,
            timeout_minutes: {
              type: "number",
              description:
                `Continue without the result after this long (1-${MAX_JOB_HOURS * 60}; default: the job's own ` +
                "limit). Set it to look in on a long render: show a gpu_preview, then wait again",
            },
          },
          required: ["job_id"],
        },
      },
      {
        name: "gpu_job_stop",
        description:
          "Stop a job on a GPU machine. Use when its log shows a mistake or its result is no longer needed, so " +
          "the machine is free for the next one. The machine itself keeps running and costing money.",
        input_schema: {
          type: "object",
          properties: { ...machineProperty, ...jobIdProperty },
          required: ["job_id"],
        },
      },
    ];
  }

  /** A call that only reads CoWork's own list of machines and connects to none. */
  static isLocalLookup(toolName: string, input: unknown): boolean {
    if (toolName !== "gpu_machines") return false;
    const machine = (input as { machine?: unknown } | null | undefined)?.machine;
    return typeof machine !== "string" || !machine.trim();
  }

  /** Asks the person whether this task may use the machine a call names. */
  async requestConsent(input: unknown, signal?: AbortSignal): Promise<boolean> {
    const machine = this.machineFor((input ?? {}) as Input);
    return requestGpuMachineConsent(this.daemon as GpuConsentDaemon, this.taskId, machine, signal);
  }

  /** Whether an earlier answer, given in this task or the one it works for, covers a call. */
  async hasConsent(input: unknown): Promise<boolean> {
    try {
      const machine = this.machineFor((input ?? {}) as Input);
      return await hasGpuMachineConsent(this.daemon as GpuConsentDaemon, this.taskId, machine);
    } catch {
      return false;
    }
  }

  /** What to tell an agent whose task cannot ask the person, and what would work instead. */
  async consentUnavailableMessage(input: unknown): Promise<string> {
    const name = textInput((input ?? {}) as Input, "machine");
    const machine = name ? `the GPU machine "${name}"` : "a GPU machine";
    const rootTaskId = await findRootTaskId(this.daemon as GpuConsentDaemon, this.taskId);
    const root = rootTaskId === this.taskId ? null : await this.daemon.getTaskById(rootTaskId);
    if (root && canAnswerInlineApproval(root, { headless: isHeadlessMode() })) {
      return `The user has not allowed ${machine} for this work yet, and a sub-agent cannot ask. Do not retry. Report back that the main task must call gpu_machines with the machine's name first; after that its sub-agents can use it.`;
    }
    return `The user has to allow ${machine} once per task, and this task cannot ask them: it is Autonomous, scheduled, or was started from a channel or the command line. Do not retry. Tell the user to start it as a normal session in the app.`;
  }

  async execute(
    name: GpuToolName,
    rawInput: unknown,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const input = (rawInput && typeof rawInput === "object" ? rawInput : {}) as Input;
    if (GpuMachineTools.isLocalLookup(name, input)) return this.listMachines();
    const machine = this.machineFor(input);
    await this.assertNetworkAllowed(machine, name);
    switch (name) {
      case "gpu_machines":
        return this.describeMachine(machine, signal);
      case "gpu_run_command":
        return this.runCommand(machine, input, signal);
      case "gpu_upload":
        return this.upload(machine, input, signal);
      case "gpu_download":
        return this.download(machine, input, signal);
      case "gpu_preview":
        return this.preview(machine, input, signal);
      case "gpu_job_start":
        return this.startJob(machine, input, signal);
      case "gpu_job_status":
        return this.jobStatus(machine, input, signal);
      case "gpu_job_wait":
        return this.waitForJob(machine, input, signal);
      case "gpu_job_stop":
        return this.stopJob(machine, input, signal);
    }
  }

  private machineFor(input: Input): GpuMachine {
    const machines = this.deps.listMachines();
    if (machines.length === 0) {
      throw new Error(
        "No GPU machine is set up. The user can add one in Settings > Integrations > GPU Machines.",
      );
    }
    const wanted = textInput(input, "machine").toLowerCase();
    if (!wanted && machines.length === 1) return machines[0];
    const found = machines.find(
      (machine) => machine.name.toLowerCase() === wanted || machine.id === wanted,
    );
    if (found) return found;
    const names = machines.map((machine) => machine.name).join(", ");
    throw new Error(
      wanted
        ? `There is no GPU machine with that name. Use one of: ${names}.`
        : `Set machine to one of: ${names}.`,
    );
  }

  private assertNetworkAllowed(machine: GpuMachine, toolName: string): Promise<void> {
    const { workspace, daemon, taskId } = this;
    const { resolveAddress } = this.deps;
    return assertMachineAllowed({ machine, toolName, workspace, daemon, taskId, resolveAddress });
  }

  private async rootTaskId(): Promise<string> {
    return findRootTaskId(this.daemon as GpuConsentDaemon, this.taskId);
  }

  private async workFolder(): Promise<string> {
    return workFolderFor(await this.rootTaskId());
  }

  private listMachines(): Record<string, unknown> {
    const machines = this.deps.listMachines();
    return {
      success: true,
      machines: machines.map((machine) => ({
        name: machine.name,
        ...(machine.hourlyUsd ? { usd_per_hour: machine.hourlyUsd } : {}),
      })),
      message: machines.length
        ? "Call gpu_machines with a machine's name to see its GPUs, free disk and tools."
        : "No GPU machine is set up. The user can add one in Settings > Integrations > GPU Machines.",
    };
  }

  private async describeMachine(
    machine: GpuMachine,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const rootTaskId = await this.rootTaskId();
    const status = await readMachineStatus(this.deps.run, machine, signal);
    const jobs = await listJobIds(this.deps.run, machine, rootTaskId, signal);
    return {
      success: true,
      machine: machine.name,
      ...(machine.hourlyUsd ? { usd_per_hour: machine.hourlyUsd } : {}),
      gpus: status.gpus.map((gpu) => ({
        number: gpu.index,
        name: gpu.name,
        memory_gb: Math.round(gpu.memoryTotalMb / 102.4) / 10,
        memory_used_gb: Math.round(gpu.memoryUsedMb / 102.4) / 10,
        busy_percent: gpu.utilizationPercent,
      })),
      driver: status.driverVersion,
      optix_runtime: status.optixRuntime === true,
      os: status.os,
      cpus: status.cpuCount,
      memory_gb: status.memoryTotalMb ? Math.round(status.memoryTotalMb / 1024) : undefined,
      free_disk_gb: status.diskFreeGb,
      installed_tools: status.tools,
      folder: `${machine.baseFolder ?? "~"}/${workFolderFor(rootTaskId)}`,
      jobs_of_this_task: jobs,
      ...this.rentalBudget(machine, rootTaskId),
      ...(status.gpus.length === 0
        ? { message: "This machine reports no NVIDIA GPU, so only its processors can be used." }
        : {}),
    };
  }

  /** For a machine this session rented: what its budget leaves, and a warning once it is close. */
  private rentalBudget(machine: GpuMachine, rootTaskId: string): Record<string, unknown> {
    const budget = this.deps.rentals?.()?.budgetOn(machine.id, rootTaskId);
    return budget ? { rental: rentalBudgetResult(budget, Date.now()) } : {};
  }

  /**
   * The files of this session on a machine it rented, to remember those that are copied: ending
   * the machine then says which are only there. Not knowing costs one more question at the end,
   * so it never fails a transfer. Null for every other machine.
   */
  private async lookAtFiles(
    machine: GpuMachine,
    rootTaskId: string,
    signal?: AbortSignal,
  ): Promise<{
    has: (name: string) => boolean;
    remember: (names: string[]) => Promise<void>;
  } | null> {
    const files = this.deps.rentals?.()?.files(machine, rootTaskId);
    if (!files) return null;
    try {
      const snapshot = await files.look(".", signal);
      return {
        has: (name) => snapshot.has(name),
        remember: (names) =>
          files
            .remember(snapshot, names)
            .catch((error) => log.warn("Copied files could not be remembered:", error)),
      };
    } catch (error) {
      if (signal?.aborted) throw error;
      log.warn("The files on a rented machine could not be listed:", error);
      return null;
    }
  }

  private async runCommand(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const result = await runMachineCommand(this.deps.run, machine, {
      command: textInput(input, "command"),
      workFolder: await this.workFolder(),
      timeoutSeconds: numberInput(
        input,
        "timeout_seconds",
        DEFAULT_RUN_SECONDS,
        1,
        MAX_GPU_RUN_SECONDS,
      ),
      gpus: gpuInput(input),
      signal,
    });
    return {
      success: result.exitCode === 0,
      machine: machine.name,
      exitCode: result.exitCode,
      stdout: shownOutput(result.stdout),
      stderr: shownOutput(result.stderr),
      // Names the exit code in a failure, as run_command does.
      ...(result.timedOut ? {} : { terminationReason: "normal" }),
      ...(result.truncated ? { truncated: true } : {}),
      ...(result.timedOut
        ? {
            error:
              "The command was ended because it ran out of time or memory. Use gpu_job_start for long work.",
          }
        : {}),
    };
  }

  private async upload(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const localPath = textInput(input, "path");
    if (!localPath) throw new Error("path is required: the workspace file or folder to send.");
    const remoteFolder = assertRemotePath(input.to, "to");
    const rootTaskId = await this.rootTaskId();
    const result = await uploadToMachine(this.deps.run, machine, {
      workspace: this.workspace,
      localPath,
      workFolder: workFolderFor(rootTaskId),
      remoteFolder,
      signal,
    });
    const now = await this.lookAtFiles(machine, rootTaskId, signal);
    await now?.remember(result.names.map((name) => path.posix.join(remoteFolder, name)));
    return {
      success: true,
      machine: machine.name,
      files: result.files,
      bytes: result.bytes,
      folder: remoteFolder,
      ...(result.skippedCount
        ? {
            left_out: result.skipped,
            left_out_count: result.skippedCount,
          }
        : {}),
    };
  }

  private async download(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const remotePath = path.posix.normalize(assertRemotePath(input.path, "path"));
    const localFolder = textInput(input, "to") || ".";
    const rootTaskId = await this.rootTaskId();
    // As they are before the copy: a file the machine changes meanwhile does not count as saved.
    const before = await this.lookAtFiles(machine, rootTaskId, signal);
    const result = await downloadFromMachine(this.deps.run, machine, {
      workspace: this.workspace,
      remotePath,
      workFolder: workFolderFor(rootTaskId),
      localFolder,
      overwrite: input.overwrite === true,
      signal,
    });
    await before?.remember(
      before.has(remotePath)
        ? [remotePath]
        : result.remoteNames.map((name) => path.posix.join(remotePath, name)),
    );
    await this.showResults(result.absolutePaths, result.files);
    return {
      success: true,
      machine: machine.name,
      files: result.files.slice(0, MAX_LISTED_FILES),
      file_count: result.files.length,
      bytes: result.bytes,
      ...(result.warning ? { warning: result.warning } : {}),
    };
  }

  /** Lists downloads in the task, and videos and pictures among its results. */
  private async showResults(absolutePaths: string[], files: string[]): Promise<void> {
    if (files.length > MAX_SHOWN_RESULTS) return;
    for (const [index, file] of files.entries()) {
      const mimeType = RESULT_TYPES[path.extname(file).toLowerCase()];
      this.daemon.logEvent(this.taskId, "file_created", {
        path: file,
        source: "gpu_download",
        // The type is what draws the picture or video in the chat.
        ...(mimeType ? { mimeType, type: mimeType.split("/")[0] } : {}),
      });
      if (!mimeType) continue;
      const { size } = await fs.promises.stat(absolutePaths[index]);
      if (size > MAX_SHOWN_RESULT_BYTES) continue;
      await this.daemon.registerArtifact?.(this.taskId, absolutePaths[index], mimeType);
    }
  }

  /** Copies frames or a clip to the scratch folder and shows them where the person reads along. */
  private async preview(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const asked = Array.isArray(input.paths) ? input.paths : [input.paths];
    const paths = asked.map((value) => assertRemotePath(value, "paths"));
    if (!paths.length || paths.length > MAX_PREVIEW_FILES || new Set(paths).size !== paths.length) {
      throw new Error(`paths must name 1 to ${MAX_PREVIEW_FILES} different files.`);
    }
    // Each preview keeps its own name, so an earlier one stays in the chat to compare with.
    const time = new Date().toTimeString().slice(0, 8).replaceAll(":", "");
    const files = paths.map((remotePath, index) => {
      const { name, ext } = path.posix.parse(remotePath);
      const mimeType = RESULT_TYPES[ext.toLowerCase()];
      if (!mimeType) {
        throw new Error(
          `${remotePath} cannot be shown. Convert it on the machine first, a frame to PNG or JPEG and a clip to MP4 (H.264, yuv420p).`,
        );
      }
      const sameName = paths.filter((other) => path.posix.parse(other).name === name).length > 1;
      const number = sameName ? `-${index + 1}` : "";
      return {
        remotePath,
        mimeType,
        name: `${name.slice(0, 60)}-${time}${number}${ext.toLowerCase()}`,
      };
    });
    const workFolder = await this.workFolder();
    const results = [];
    for (const file of files) {
      const result = await downloadFromMachine(this.deps.run, machine, {
        workspace: this.workspace,
        remotePath: file.remotePath,
        workFolder,
        localFolder: PREVIEW_FOLDER,
        overwrite: true,
        asFile: { name: file.name, maxBytes: MAX_PREVIEW_BYTES },
        signal,
      });
      results.push({ ...file, path: result.files[0], absolutePath: result.absolutePaths[0] });
    }
    const shown: GpuPreviewShown = {
      machine: machine.name,
      files: results.map((result) => ({
        path: result.path,
        kind: result.mimeType.startsWith("video/") ? "video" : "image",
      })),
    };
    for (const taskId of await this.previewTaskIds()) {
      this.daemon.logEvent(taskId, "gpu_preview_shown", shown);
    }
    const frames = results.filter(({ mimeType }) => mimeType.startsWith("image/"));
    const seen = await this.framesForModel(machine, frames.slice(0, MAX_FRAMES_FOR_MODEL));
    return {
      success: true,
      machine: machine.name,
      shown_to_user: results.map((result) => result.path),
      ...(seen.length > 0 ? { preview_id: keepGpuPreviewImages(seen) } : {}),
      message:
        "The user sees this in the chat now. Say in a sentence what it shows and what you will do next." +
        (seen.length < results.length
          ? ` You see ${seen.length} of ${results.length}: to judge a clip, preview a few of its frames.`
          : ""),
    };
  }

  /** A sub-agent's preview belongs in the chat the person has open, too. */
  private async previewTaskIds(): Promise<Set<string>> {
    const rootTaskId = await this.rootTaskId();
    const root = await this.daemon.getTaskById(rootTaskId);
    const rootFolder = root && this.daemon.getWorkspaceById?.(root.workspaceId)?.path;
    return new Set([this.taskId, ...(rootFolder === this.workspace.path ? [rootTaskId] : [])]);
  }

  private async framesForModel(
    machine: GpuMachine,
    frames: { name: string; remotePath: string; absolutePath: string; mimeType: string }[],
  ): Promise<GpuPreviewImage[]> {
    const images: GpuPreviewImage[] = [];
    for (const { name, remotePath, absolutePath, mimeType } of frames) {
      const small = await downscaleImage(await fs.promises.readFile(absolutePath), mimeType, {
        maxDimension: FRAME_SIZE_FOR_MODEL,
      });
      if (small.buffer.length > MAX_FRAME_BYTES_FOR_MODEL) continue;
      images.push({
        name,
        image: {
          type: "image",
          data: small.buffer.toString("base64"),
          mimeType: small.mimeType as LLMImageMimeType,
          originalSizeBytes: small.buffer.length,
          openedWith: `gpu_preview of ${remotePath} on ${machine.name}`,
        },
      });
    }
    return images;
  }

  private async startJob(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const name = textInput(input, "name");
    if (!name) throw new Error("name is required: a short name for the job.");
    const hours = numberInput(input, "max_hours", DEFAULT_JOB_HOURS, 0.05, MAX_JOB_HOURS);
    const limitSeconds = Math.round(hours * 3600);
    const rootTaskId = await this.rootTaskId();
    const jobId = createJobId(rootTaskId, name);
    await startJob(this.deps.run, machine, {
      jobId,
      command: textInput(input, "command"),
      workFolder: workFolderFor(rootTaskId),
      limitSeconds,
      gpus: gpuInput(input),
      signal,
    }).catch((error) => this.recoverStart(machine, jobId, error, signal));
    await this.reportJob(machine, { jobId, state: "running", elapsedSeconds: 0, limitSeconds });
    const highestCost = estimateGpuCostUsd(machine, limitSeconds);
    return {
      success: true,
      machine: machine.name,
      job_id: jobId,
      state: "running",
      ends_after_hours: hours,
      ...this.rentalBudget(machine, rootTaskId),
      ...(highestCost === undefined ? {} : { highest_cost_usd: highestCost }),
      message: "Use gpu_job_wait to continue when it ends, or gpu_job_status to read its log.",
    };
  }

  /**
   * The connection can break after the job began. A job nobody knows of would hold the GPU for
   * hours, so ask the machine: a job that ran counts as started, or is ended after a cancel.
   */
  private async recoverStart(
    machine: GpuMachine,
    jobId: string,
    error: unknown,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!(error instanceof GpuMachineSshError)) throw error;
    const status = await readJobStatus(this.deps.run, machine, jobId).catch(() => null);
    if (!status) {
      throw new GpuMachineSshError(
        `${error.message} The job may have started all the same: check ${jobId} with gpu_job_status before starting it again.`,
      );
    }
    if (status.state === "missing" || status.state === "lost") throw error;
    if (!signal?.aborted) return;
    await this.reportJob(machine, status);
    if (status.state !== "running") throw error;
    await stopJob(this.deps.run, machine, jobId);
    await this.reportJob(machine, await readJobStatus(this.deps.run, machine, jobId));
    throw error;
  }

  /** Shows the job in the task, and in the task the person started when a sub-agent runs it. */
  private async reportJob(
    machine: GpuMachine,
    status: Pick<GpuJobStatus, "jobId" | "state" | "elapsedSeconds" | "limitSeconds">,
  ): Promise<void> {
    if (status.state === "missing" || this.reportedStates.get(status.jobId) === status.state)
      return;
    this.reportedStates.set(status.jobId, status.state);
    const update: GpuJobUpdate = {
      job_id: status.jobId,
      machine_id: machine.id,
      machine: machine.name,
      state: status.state,
      elapsed_seconds: status.elapsedSeconds,
      limit_seconds: status.limitSeconds,
      usd_per_hour: machine.hourlyUsd,
    };
    for (const taskId of new Set([this.taskId, await this.rootTaskId()])) {
      this.daemon.logEvent(taskId, "gpu_job_updated", update);
    }
  }

  private async describeJob(
    machine: GpuMachine,
    status: GpuJobStatus,
    /** The agent asked for the job to end, so an ended job is no problem. */
    stopping = false,
  ): Promise<Record<string, unknown>> {
    await this.reportJob(machine, status);
    const cost = estimateGpuCostUsd(machine, status.elapsedSeconds ?? -1);
    const problems: Partial<Record<GpuJobStatus["state"], string>> = {
      failed: `The job failed with exit code ${status.exitCode ?? "unknown"}.`,
      timed_out: "The job reached its time limit (max_hours) and was ended.",
      stopped: "The job was stopped.",
      lost: "The job ended without a result, usually because the machine restarted.",
      missing: "There is no such job on this machine.",
    };
    if (stopping && status.state === "running") problems.running = "The job is still running.";
    const problem = stopping && isGpuJobOver(status.state) ? undefined : problems[status.state];
    const log = shownOutput(status.log);
    return {
      success: !problem,
      machine: machine.name,
      job_id: status.jobId,
      state: status.state,
      ...(status.exitCode === undefined ? {} : { exitCode: status.exitCode }),
      ...(status.elapsedSeconds === undefined ? {} : { elapsed_seconds: status.elapsedSeconds }),
      ...(status.limitSeconds === undefined ? {} : { limit_seconds: status.limitSeconds }),
      ...(cost === undefined ? {} : { machine_cost_usd: cost }),
      ...this.rentalBudget(machine, await this.rootTaskId()),
      log_bytes: status.logBytes,
      // A failed result reaches the model as its error and output only, so the log goes there.
      ...(problem ? { error: `${gpuJobName(status.jobId)}: ${problem}`, stdout: log } : { log }),
    };
  }

  private async jobStatus(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const logBytes = numberInput(input, "log_bytes", DEFAULT_LOG_BYTES, 100, MAX_LOG_BYTES);
    const status = await readJobStatus(this.deps.run, machine, jobInput(input), {
      logBytes,
      signal,
    });
    return this.describeJob(machine, status);
  }

  private async waitForJob(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const jobId = jobInput(input);
    const askedMinutes =
      input.timeout_minutes === undefined || input.timeout_minutes === null
        ? undefined
        : numberInput(input, "timeout_minutes", 1, 1, MAX_JOB_HOURS * 60);
    const askedMs = askedMinutes === undefined ? Infinity : askedMinutes * 60_000;
    const canPark =
      typeof this.daemon.beginEventWait === "function" &&
      this.daemon.hasEventWaitSupport?.() === true;
    const inlineMs = Math.min(askedMs, canPark ? INLINE_WAIT_MS : INLINE_WAIT_WITHOUT_EVENTS_MS);

    const started = Date.now();
    let status = await readJobStatus(this.deps.run, machine, jobId, { signal });
    while (!isGpuJobOver(status.state) && Date.now() - started < inlineMs) {
      await this.deps.sleep(INLINE_POLL_MS, signal);
      if (signal?.aborted) throw new Error("Cancelled.");
      status = await readJobStatus(this.deps.run, machine, jobId, { signal });
    }
    if (isGpuJobOver(status.state)) return this.describeJob(machine, status);

    const remainingMs = askedMs - (Date.now() - started);
    if (!canPark || remainingMs < 60_000) {
      return {
        ...(await this.describeJob(machine, status)),
        message: "The job is still running. Call gpu_job_wait again to keep waiting.",
      };
    }
    // The job ends by itself at its limit; the extra time covers noticing that.
    const untilLimitMs =
      ((status.limitSeconds ?? MAX_JOB_HOURS * 3600) - (status.elapsedSeconds ?? 0)) * 1000;
    // A budget ends the machine whatever runs there, so the task wakes in time to save its files.
    const budget = this.deps.rentals?.()?.budgetOn(machine.id, await this.rootTaskId());
    const wakesForBudget = budget && Date.now() < budget.warnsAt;
    const untilBudgetMs = budget
      ? (wakesForBudget ? budget.warnsAt : budget.stopsAt - 3 * 60_000) - Date.now()
      : Infinity;
    const { expiresAt } = await this.daemon.beginEventWait(this.taskId, {
      source: "gpu_job",
      conditions: gpuJobWaitConditions(machine.id, jobId),
      timeoutMs: Math.max(60_000, Math.min(remainingMs, untilLimitMs + 15 * 60_000, untilBudgetMs)),
      reason: `GPU job ${gpuJobName(jobId)} on ${machine.name}`,
    });
    return {
      ...(await this.describeJob(machine, status)),
      status: "waiting",
      expires_at: new Date(expiresAt).toISOString(),
      message:
        "Waiting is set up. Finish this turn now with a short note of what you are waiting for; " +
        "the task continues when the job ends or when the wait times out." +
        (budget
          ? " The wait ends at the latest shortly before the budget ends the machine: download what is done then, or ask for more with gpu_rental_extend."
          : ""),
    };
  }

  private async stopJob(
    machine: GpuMachine,
    input: Input,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const jobId = jobInput(input);
    await stopJob(this.deps.run, machine, jobId, signal);
    const status = await readJobStatus(this.deps.run, machine, jobId, { signal });
    return this.describeJob(machine, status, true);
  }
}
