/**
 * GPU machines: computers the person rents or owns (Lambda, RunPod, Vast.ai, a workstation on
 * the network) that CoWork reaches over SSH. The person adds them in Settings; the agent can
 * only use the ones listed there and never supplies an address itself.
 */
import { isValidSshHostKey } from "./ssh-host-key";

export interface GpuMachine {
  id: string;
  name: string;
  /** Host name, IP address or a `Host` alias from the person's own ~/.ssh/config. */
  host: string;
  /** Empty: ssh decides (its config file, then the local user name). */
  user?: string;
  port?: number;
  /** Path of a private key file. The key itself is never read or stored by CoWork. */
  identityFile?: string;
  /** What the provider charges per hour in US dollars; used for estimates only. */
  hourlyUsd?: number;
  /**
   * Folder on the machine that holds everything CoWork writes there: task folders and job logs.
   * Empty: the home folder. Rented machines often keep only one disk after they are shut down.
   */
  baseFolder?: string;
  /** Host key the person trusted in CoWork ("<type> <base64>"); else ssh's known_hosts decides. */
  hostKey?: string;
}

export type GpuMachineInput = Omit<GpuMachine, "id" | "hostKey"> & { id?: string };

export interface GpuInfo {
  index: number;
  name: string;
  memoryTotalMb: number;
  memoryUsedMb: number;
  utilizationPercent: number;
}

/** What a machine reports about itself. */
export interface GpuMachineStatus {
  gpus: GpuInfo[];
  driverVersion?: string;
  os?: string;
  cpuCount?: number;
  memoryTotalMb?: number;
  diskFreeGb?: number;
  /** The OptiX runtime that ships with NVIDIA's driver is installed. */
  optixRuntime?: boolean;
  /** Tools found on the machine, such as ffmpeg, nvcc or blender. */
  tools: string[];
}

export interface GpuMachineHostKeyReview {
  /** unknown: never seen before. changed: differs from the key trusted earlier. */
  issue: "unknown" | "changed";
  keyType?: string;
  fingerprint?: string;
}

export interface GpuMachineCheckResult {
  ok: boolean;
  status?: GpuMachineStatus;
  error?: string;
  hostKeyReview?: GpuMachineHostKeyReview;
}

export type GpuJobState =
  | "running"
  | "finished"
  | "failed"
  | "timed_out"
  | "stopped"
  /** The machine restarted, or something other than CoWork ended the job. */
  | "lost"
  | "missing";

/** Logged on a task when a job of it starts or changes state (event `gpu_job_updated`). */
export interface GpuJobUpdate {
  job_id: string;
  machine_id: string;
  machine?: string;
  state: GpuJobState;
  elapsed_seconds?: number;
  limit_seconds?: number;
  usd_per_hour?: number;
}

/**
 * Logged on a task when the agent shows frames or a clip (event `gpu_preview_shown`). Not a
 * `file_created`: a preview is no result, and must not count as a file the task delivered.
 */
export interface GpuPreviewShown {
  machine: string;
  /** Workspace-relative paths. */
  files: { path: string; kind: "image" | "video" }[];
}

/** What a machine says about one job when the task view asks. */
export interface GpuJobReport {
  state: GpuJobState;
  elapsedSeconds?: number;
  /** The last line the job printed, for a progress display. */
  lastLine?: string;
}

const JOB_ID_PATTERN = /^[a-z0-9]{1,16}-[a-z0-9-]{1,40}-[a-f0-9]{6}$/;

export function isGpuJobId(value: unknown): value is string {
  return typeof value === "string" && JOB_ID_PATTERN.test(value);
}

/** `4f2a99c1-render-shot-3-9b1c2d` is shown as `render-shot-3`. */
export function gpuJobName(jobId: string): string {
  return isGpuJobId(jobId) ? jobId.split("-").slice(1, -1).join("-") : jobId;
}

export const GPU_MACHINE_IPC_CHANNELS = {
  LIST: "gpuMachines:list",
  SAVE: "gpuMachines:save",
  REMOVE: "gpuMachines:remove",
  CHECK: "gpuMachines:check",
  TRUST_HOST_KEY: "gpuMachines:trustHostKey",
  TASK_JOB_EVENTS: "gpuMachines:taskJobEvents",
  JOB_STATUS: "gpuMachines:jobStatus",
  JOB_STOP: "gpuMachines:jobStop",
} as const;

/** The agent tools that use these machines. */
export const GPU_TOOL_NAMES = [
  "gpu_machines",
  "gpu_run_command",
  "gpu_upload",
  "gpu_download",
  "gpu_preview",
  "gpu_job_start",
  "gpu_job_status",
  "gpu_job_wait",
  "gpu_job_stop",
] as const;

export type GpuToolName = (typeof GPU_TOOL_NAMES)[number];

/** The tools that change something on a machine or in the workspace, or hold up the task. */
export const GPU_CHANGE_TOOLS: readonly GpuToolName[] = GPU_TOOL_NAMES.filter(
  (name) => name !== "gpu_machines" && name !== "gpu_job_status",
);

export function isGpuToolName(name: string): name is GpuToolName {
  return (GPU_TOOL_NAMES as readonly string[]).includes(name);
}

/**
 * Renting a machine at a connected cloud account. A list of its own, because these never take the
 * consent of one machine: renting and more money ask the person every time.
 */
export const GPU_RENTAL_TOOL_NAMES = [
  "gpu_rental_offers",
  "gpu_rent",
  "gpu_rental_status",
  "gpu_rental_extend",
  "gpu_end_rental",
] as const;

export type GpuRentalToolName = (typeof GPU_RENTAL_TOOL_NAMES)[number];

export function isGpuRentalToolName(name: string): name is GpuRentalToolName {
  return (GPU_RENTAL_TOOL_NAMES as readonly string[]).includes(name);
}

/** The two that spend money the person has not agreed to yet. */
export function spendsOnGpuRental(name: string): boolean {
  return name === "gpu_rent" || name === "gpu_rental_extend";
}

export const MAX_GPU_MACHINES = 20;
/** Longest a command may take while the agent waits for it; longer work is a job. */
export const MAX_GPU_RUN_SECONDS = 600;
/** Longest one upload or download may take. */
export const GPU_TRANSFER_TIMEOUT_MS = 40 * 60_000;
export const MAX_GPU_HOURLY_USD = 10_000;

// A name or alias that ssh can never read as an option, a user@host pair or a pattern.
const HOST_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,252})$/;
const IPV6_PATTERN = /^\[?[0-9A-Fa-f:.]{2,45}\]?$/;
const USER_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/;
const PRINTABLE_PATTERN = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u;

export function isValidGpuHost(host: string): boolean {
  return HOST_PATTERN.test(host) || (host.includes(":") && IPV6_PATTERN.test(host));
}

/** A problem with what the person typed, in words for them, or null when it can be saved. */
export function describeGpuMachineError(input: GpuMachineInput): string | null {
  const name = input.name.trim();
  if (!name) return "Give the machine a name.";
  if (name.length > 60 || !PRINTABLE_PATTERN.test(name)) {
    return "The name can have up to 60 ordinary characters.";
  }
  const host = input.host.trim();
  if (!host) return "Enter the machine's address.";
  if (host.includes("@")) return "Put the user name in its own field, and only the address here.";
  if (!isValidGpuHost(host)) {
    return "The address must be a host name, an IP address or a name from your SSH config.";
  }
  const user = input.user?.trim();
  if (user && !USER_PATTERN.test(user)) {
    return "The user name can have letters, digits, dots, dashes and underscores.";
  }
  if (
    input.port !== undefined &&
    (!Number.isInteger(input.port) || input.port < 1 || input.port > 65_535)
  ) {
    return "The port must be a whole number from 1 to 65535.";
  }
  const key = input.identityFile?.trim();
  if (key) {
    const absolute = key.startsWith("/") || key.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(key);
    // ssh expands % and $ in this option, so a path holding one would not mean what it says.
    if (!absolute || key.length > 1_000 || /[%$"]/.test(key) || !PRINTABLE_PATTERN.test(key)) {
      return "The key file must be a full path, such as ~/.ssh/lambda.pem.";
    }
    if (key.endsWith(".pub")) return "Choose the private key file, not the .pub file.";
  }
  const folder = input.baseFolder?.trim();
  if (folder) {
    const parts = folder.replace(/^~?\//, "").replace(/\/+$/, "").split("/");
    if (
      !/^~?\//.test(folder) ||
      folder.length > 500 ||
      parts.some((part) => !/^[A-Za-z0-9_][A-Za-z0-9._ -]*$/.test(part))
    ) {
      return "The folder must be a full path on the machine, such as /workspace or ~/projects.";
    }
  }
  if (
    input.hourlyUsd !== undefined &&
    (!Number.isFinite(input.hourlyUsd) ||
      input.hourlyUsd < 0 ||
      input.hourlyUsd > MAX_GPU_HOURLY_USD)
  ) {
    return "The hourly price must be a number of US dollars.";
  }
  return null;
}

/** A stored machine, or null when the value is not one that could have been saved. */
export function normalizeGpuMachine(value: unknown): GpuMachine | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const text = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  const id = text("id");
  if (!/^[A-Za-z0-9-]{1,64}$/.test(id)) return null;
  const machine: GpuMachine = { id, name: text("name"), host: text("host") };
  if (text("user")) machine.user = text("user");
  if (typeof raw.port === "number") machine.port = raw.port;
  if (text("identityFile")) machine.identityFile = text("identityFile");
  if (typeof raw.hourlyUsd === "number") machine.hourlyUsd = raw.hourlyUsd;
  if (text("baseFolder")) machine.baseFolder = text("baseFolder").replace(/\/+$/, "");
  if (describeGpuMachineError(machine)) return null;
  if (isValidSshHostKey(raw.hostKey)) machine.hostKey = raw.hostKey;
  return machine;
}

/** `ubuntu@203.0.113.5:2222`, for people to recognise the machine by. */
export function gpuMachineAddress(machine: Pick<GpuMachine, "host" | "user" | "port">): string {
  const user = machine.user ? `${machine.user}@` : "";
  const port = machine.port && machine.port !== 22 ? `:${machine.port}` : "";
  return `${user}${machine.host}${port}`;
}

/**
 * What a person pastes from a provider's page: `203.0.113.5`, `ubuntu@203.0.113.5` or
 * `ssh -i ~/.ssh/key.pem -p 2222 ubuntu@203.0.113.5`. Null when no single address is in it.
 */
export function parseGpuAddress(
  text: string,
): Pick<GpuMachine, "host" | "user" | "port" | "identityFile"> | null {
  const words = text.trim().split(/\s+/);
  if (words[0]?.toLowerCase() === "ssh") words.shift();
  let port: number | undefined;
  let identityFile: string | undefined;
  let place: string | undefined;
  while (words.length > 0) {
    const word = words.shift() as string;
    const flag = /^-([ip])(.*)$/.exec(word);
    if (flag) {
      const value = flag[2] || words.shift();
      if (!value) return null;
      if (flag[1] === "i") identityFile = value.replace(/^(["'])(.*)\1$/, "$2");
      else port = Number(value);
    } else if (word.startsWith("-") || place !== undefined) return null;
    else place = word;
  }
  if (!place) return null;
  const at = place.lastIndexOf("@");
  const user = at > 0 ? place.slice(0, at) : undefined;
  let host = place.slice(at + 1);
  const withPort = /^([^:]+):(\d+)$/.exec(host);
  if (withPort) {
    host = withPort[1];
    port ??= Number(withPort[2]);
  }
  if (!isValidGpuHost(host)) return null;
  return {
    host,
    ...(user ? { user } : {}),
    ...(port === undefined ? {} : { port }),
    ...(identityFile ? { identityFile } : {}),
  };
}

/** What the machine cost for a stretch of time, or undefined when no price was given. */
export function estimateGpuCostUsd(
  machine: Pick<GpuMachine, "hourlyUsd">,
  seconds: number,
): number | undefined {
  if (!machine.hourlyUsd || !Number.isFinite(seconds) || seconds < 0) return undefined;
  return Math.round((machine.hourlyUsd * seconds * 100) / 3600) / 100;
}
