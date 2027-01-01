/**
 * What CoWork does on a GPU machine: look at it, run a command, and start jobs that keep running
 * after the connection closes. Everything a job needs lives on the machine itself, under
 * .cowork/jobs/<job id>/ in its base folder (the home folder unless Settings names another), so
 * a job started before CoWork restarted can still be followed.
 *
 * The scripts below are fixed text. Values reach them as positional arguments and the agent's
 * command arrives on standard input, so neither is ever spliced into a script.
 */
import { randomBytes } from "crypto";
import * as path from "path";
import {
  isGpuJobId,
  MAX_GPU_RUN_SECONDS,
  type GpuInfo,
  type GpuJobState,
  type GpuMachine,
  type GpuMachineStatus,
} from "../../shared/gpu-machines";
import { createLogger } from "../utils/logger";
import { GpuMachineSshError, machineScript, type RemoteRunner } from "./ssh";

const log = createLogger("GpuMachines");

/** Linux passes one argument of at most 128 KiB, which is how the command reaches bash. */
export const MAX_COMMAND_BYTES = 100_000;
export const MAX_JOB_HOURS = 72;
export const MAX_LOG_BYTES = 48_000;
const QUICK_TIMEOUT_MS = 45_000;

export interface GpuJobStatus {
  jobId: string;
  state: GpuJobState;
  exitCode?: number;
  elapsedSeconds?: number;
  limitSeconds?: number;
  log: string;
  logBytes: number;
}

const WORK_FOLDER_PATTERN = /^cowork\/[A-Za-z0-9-]{1,64}$/;

/** The folder, below the machine's base folder, that a task and its sub-agents share on a machine. */
export function workFolderFor(rootTaskId: string): string {
  const id = rootTaskId.replace(/[^A-Za-z0-9-]/g, "").slice(0, 12);
  const folder = `cowork/${id || "task"}`;
  if (!WORK_FOLDER_PATTERN.test(folder)) throw new Error("Invalid task id");
  return folder;
}

export function createJobId(rootTaskId: string, name: string): string {
  const task =
    rootTaskId
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 8) || "task";
  const slug =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32)
      .replace(/-+$/, "") || "job";
  return `${task}-${slug}-${randomBytes(3).toString("hex")}`;
}

const STATUS_SCRIPT = `
echo "os=$( (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -s)"
echo "cpus=$(nproc 2>/dev/null)"
echo "memory=$(awk '/^MemTotal/ {print int($2/1024)}' /proc/meminfo 2>/dev/null)"
[ -d "$base" ] || base="$HOME"
echo "disk=$(df -Pk "$base" 2>/dev/null | awk 'NR==2 {print int($4/1048576)}')"
if command -v nvidia-smi >/dev/null 2>&1; then
  echo "driver=$(nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>/dev/null | head -n 1)"
  nvidia-smi --query-gpu=index,name,memory.total,memory.used,utilization.gpu --format=csv,noheader,nounits 2>/dev/null | sed 's/^/gpu=/'
fi
if ldconfig -p 2>/dev/null | grep -q libnvoptix; then echo "optix=1"; fi
for tool in nvcc gcc cmake git python3 uv ffmpeg blender docker rsync; do
  if command -v "$tool" >/dev/null 2>&1; then echo "tool=$tool"; fi
done
`;

export function parseMachineStatus(output: string): GpuMachineStatus {
  const status: GpuMachineStatus = { gpus: [], tools: [] };
  const wholeNumber = (value: string) => (/^\d{1,12}$/.test(value) ? Number(value) : undefined);
  for (const line of output.split("\n")) {
    const at = line.indexOf("=");
    if (at < 0) continue;
    const key = line.slice(0, at);
    const value = line.slice(at + 1).trim();
    if (!value) continue;
    if (key === "os") status.os = value.slice(0, 120);
    else if (key === "cpus") status.cpuCount = wholeNumber(value);
    else if (key === "memory") status.memoryTotalMb = wholeNumber(value);
    else if (key === "disk") status.diskFreeGb = wholeNumber(value);
    else if (key === "driver") status.driverVersion = value.slice(0, 40);
    else if (key === "optix") status.optixRuntime = true;
    else if (key === "tool") status.tools.push(value.slice(0, 40));
    else if (key === "gpu") {
      const [index, name, total, used, utilization] = value.split(",").map((part) => part.trim());
      const gpu: GpuInfo = {
        index: Number(index),
        name: (name ?? "").slice(0, 80),
        // Some cards report "[N/A]" for a value they do not measure.
        memoryTotalMb: Number(total) || 0,
        memoryUsedMb: Number(used) || 0,
        utilizationPercent: Number(utilization) || 0,
      };
      if (Number.isInteger(gpu.index) && gpu.name) status.gpus.push(gpu);
    }
  }
  return status;
}

export async function readMachineStatus(
  run: RemoteRunner,
  machine: GpuMachine,
  signal?: AbortSignal,
): Promise<GpuMachineStatus> {
  const result = await run(machine, machineScript(machine, STATUS_SCRIPT), {
    timeoutMs: QUICK_TIMEOUT_MS,
    signal,
  });
  return parseMachineStatus(result.stdout);
}

// The command runs with no input of its own: a program that reads standard input, as ffmpeg
// does, would otherwise swallow the rest of a script sent that way.
const RUN_SCRIPT = `
running="$base/.cowork/jobs/$1.pid"
mkdir -p "$base/$2" "$base/.cowork/jobs" && cd "$base/$2" || exit 97
command=$(cat)
if [ -n "$4" ]; then export CUDA_VISIBLE_DEVICES="$4"; fi
timeout --kill-after=10 "$3" bash -lc "$command" </dev/null &
child=$!
echo "$child" >"$running"
wait "$child"
code=$?
rm -f "$running"
exit "$code"
`;

// Closing the connection does not end a command there. Its file is gone once it has ended.
const CANCEL_SCRIPT = `
running="$base/.cowork/jobs/$1.pid"
for _ in 1 2 3; do [ -s "$running" ] && break; sleep 1; done
[ -s "$running" ] && kill -TERM "$(cat "$running")" 2>/dev/null
rm -f "$running"
`;

export interface RunCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
}

function assertCommand(command: string): void {
  if (!command.trim()) throw new Error("command is required.");
  if (Buffer.byteLength(command, "utf8") > MAX_COMMAND_BYTES) {
    throw new Error("The command is too long. Upload it as a script file and run that instead.");
  }
  if (command.includes("\0")) throw new Error("The command must be text.");
}

const gpuList = (gpus?: readonly number[]) => (gpus ?? []).join(",");

export async function runMachineCommand(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    command: string;
    workFolder: string;
    timeoutSeconds: number;
    gpus?: readonly number[];
    signal?: AbortSignal;
  },
): Promise<RunCommandResult> {
  assertCommand(input.command);
  const seconds = Math.min(MAX_GPU_RUN_SECONDS, Math.max(1, Math.round(input.timeoutSeconds)));
  // Starts like the ids of the task's jobs, so that a look at the machine can tell whose it is.
  const id = createJobId(path.posix.basename(input.workFolder), "command");
  const result = await run(
    machine,
    machineScript(machine, RUN_SCRIPT, [id, input.workFolder, `${seconds}s`, gpuList(input.gpus)]),
    {
      input: input.command,
      // The machine ends the command itself; this only covers a connection that hangs.
      timeoutMs: (seconds + 45) * 1000,
      signal: input.signal,
    },
  ).catch((error: unknown) => {
    if (input.signal?.aborted) {
      run(machine, machineScript(machine, CANCEL_SCRIPT, [id]), {
        timeoutMs: QUICK_TIMEOUT_MS,
      }).catch((reason) => log.warn("Could not end a cancelled command:", reason));
    }
    throw error;
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout,
    stderr: result.stderr,
    truncated: result.truncated,
    timedOut: result.exitCode === 124 || result.exitCode === 137,
  };
}

// Runs apart from the connection (its own session) and records how the job ended. "exit" is
// moved into place last, so whoever sees it can also read the finished log and the end time.
const JOB_RUNNER = `
job="$1"; work="$2"; limit="$3"
cd "$work" || exit 97
timeout --kill-after=30 "$limit" bash -l "$job/command.sh" >"$job/output.log" 2>&1 </dev/null &
child=$!
echo "$child" >"$job/child"
wait "$child"
code=$?
date +%s >"$job/ended"
echo "$code" >"$job/exit.new"
mv "$job/exit.new" "$job/exit"
`;

const START_SCRIPT = `
set -e
umask 077
job="$base/.cowork/jobs/$1"; work="$base/$2"
mkdir -p "$base/.cowork/jobs" "$work"
mkdir "$job"
cat >"$job/command.sh"
[ "$(wc -c <"$job/command.sh")" -eq "$6" ] # a broken connection can cut it short
printf '%s\\n' "$5" >"$job/run.sh"
cat /proc/sys/kernel/random/boot_id >"$job/boot" 2>/dev/null || true
echo "$3" >"$job/limit"
: >"$job/output.log"
date +%s >"$job/started"
if [ -n "$4" ]; then export CUDA_VISIBLE_DEVICES="$4"; fi
setsid nohup bash "$job/run.sh" "$job" "$work" "$3" >/dev/null 2>&1 </dev/null &
echo "$!" >"$job/pid"
echo started
`;

export async function startJob(
  run: RemoteRunner,
  machine: GpuMachine,
  input: {
    jobId: string;
    command: string;
    workFolder: string;
    limitSeconds: number;
    gpus?: readonly number[];
    signal?: AbortSignal;
  },
): Promise<void> {
  assertCommand(input.command);
  const result = await run(
    machine,
    machineScript(machine, START_SCRIPT, [
      input.jobId,
      input.workFolder,
      String(input.limitSeconds),
      gpuList(input.gpus),
      JOB_RUNNER,
      String(Buffer.byteLength(input.command, "utf8")),
    ]),
    { input: input.command, timeoutMs: QUICK_TIMEOUT_MS, signal: input.signal },
  );
  if (result.exitCode !== 0 || !result.stdout.includes("started")) {
    throw new GpuMachineSshError(
      `The job could not be started on ${machine.name}: ${result.stderr.trim().slice(-400) || `exit code ${result.exitCode}`}`,
    );
  }
}

// A process number alone is not proof: after a restart it can belong to something else.
const JOB_STATUS_SCRIPT = `
job="$base/.cowork/jobs/$1"
if [ ! -d "$job" ]; then echo "state=missing"; exit 0; fi
read_file() { cat "$job/$1" 2>/dev/null; }
alive() {
  boot=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)
  [ "$boot" = "$(read_file boot)" ] && kill -0 "$(read_file pid)" 2>/dev/null
}
# Check the process before reading its result. A job may finish while we read its PID.
state=lost
if alive; then state=running
elif [ ! -f "$job/exit" ]; then sleep 1; fi
now=$(date +%s)
if [ -f "$job/exit" ]; then
  state=ended; echo "exit=$(read_file exit)"; now=$(read_file ended)
fi
echo "state=$state"
if [ -f "$job/stopped" ]; then echo "stopped=1"; fi
echo "elapsed=$((now - $(read_file started)))"
echo "limit=$(read_file limit)"
echo "size=$(wc -c <"$job/output.log")"
echo "log:"
tail -c "$2" "$job/output.log"
`;

/** Progress bars redraw one line with carriage returns; only the last state of each matters. */
export function collapseRedraws(text: string): string {
  return text
    .split("\n")
    .map((line) => line.replace(/\r+$/, "").split("\r").at(-1) ?? "")
    .join("\n");
}

export function parseJobStatus(jobId: string, output: string): GpuJobStatus {
  const marker = output.indexOf("log:\n");
  const head = marker < 0 ? output : output.slice(0, marker);
  const log = marker < 0 ? "" : collapseRedraws(output.slice(marker + 5));
  const fields = new Map(
    head.split("\n").map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1).trim()] as const;
    }),
  );
  const number = (key: string) => {
    const value = fields.get(key);
    return value && /^\d{1,15}$/.test(value) ? Number(value) : undefined;
  };
  const exitCode = number("exit");
  const elapsedSeconds = number("elapsed");
  const limitSeconds = number("limit");
  const reported = fields.get("state");
  let state: GpuJobState;
  if (reported === "missing" || reported === "running") state = reported;
  else if (reported !== "ended") state = "lost";
  else if (fields.has("stopped")) state = "stopped";
  else if (exitCode === 0) state = "finished";
  else if (
    (exitCode === 124 || exitCode === 137) &&
    limitSeconds !== undefined &&
    (elapsedSeconds ?? 0) >= limitSeconds
  ) {
    state = "timed_out";
  } else state = "failed";
  return {
    jobId,
    state,
    log,
    logBytes: number("size") ?? 0,
    ...(exitCode !== undefined ? { exitCode } : {}),
    ...(elapsedSeconds !== undefined ? { elapsedSeconds } : {}),
    ...(limitSeconds !== undefined ? { limitSeconds } : {}),
  };
}

export async function readJobStatus(
  run: RemoteRunner,
  machine: GpuMachine,
  jobId: string,
  options: { logBytes?: number; signal?: AbortSignal } = {},
): Promise<GpuJobStatus> {
  const bytes = Math.min(MAX_LOG_BYTES, Math.max(1, Math.round(options.logBytes ?? 4_000)));
  const result = await run(
    machine,
    machineScript(machine, JOB_STATUS_SCRIPT, [jobId, String(bytes)]),
    {
      timeoutMs: QUICK_TIMEOUT_MS,
      signal: options.signal,
    },
  );
  if (!result.stdout.includes("state=")) {
    throw new GpuMachineSshError(`${machine.name} did not report the state of the job.`);
  }
  return parseJobStatus(jobId, result.stdout);
}

// `timeout` passes the signal on to everything the job started, then insists after 30 seconds.
const STOP_SCRIPT = `
job="$base/.cowork/jobs/$1"
[ -d "$job" ] && [ ! -f "$job/exit" ] || exit 0
[ "$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)" = "$(cat "$job/boot" 2>/dev/null)" ] || exit 0
: >"$job/stopped"
kill -TERM "$(cat "$job/child")" 2>/dev/null || true
for _ in $(seq 1 35); do [ -f "$job/exit" ] && exit 0; sleep 1; done
`;

export async function stopJob(
  run: RemoteRunner,
  machine: GpuMachine,
  jobId: string,
  signal?: AbortSignal,
): Promise<void> {
  await run(machine, machineScript(machine, STOP_SCRIPT, [jobId]), { timeoutMs: 60_000, signal });
}

const RUNNING_SCRIPT = `
cd "$base/.cowork/jobs" 2>/dev/null || { echo end; exit 0; }
boot=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)
for job in */; do
  [ -f "\${job}pid" ] && [ ! -f "\${job}exit" ] || continue
  [ "$(cat "\${job}boot" 2>/dev/null)" = "$boot" ] || continue
  kill -0 "$(cat "\${job}pid")" 2>/dev/null && echo "job=\${job%/}"
done
for file in *.pid; do
  [ -s "$file" ] && kill -0 "$(cat "$file")" 2>/dev/null && echo "command=\${file%.pid}"
done
echo end
`;

/**
 * Everything CoWork started on a machine that still runs, whoever asked for it: jobs by their id,
 * and commands somebody waits for. Throws when the machine did not answer in full.
 */
export async function listRunning(
  run: RemoteRunner,
  machine: GpuMachine,
  signal?: AbortSignal,
): Promise<{ jobs: string[]; commands: string[] }> {
  const result = await run(machine, machineScript(machine, RUNNING_SCRIPT), {
    timeoutMs: QUICK_TIMEOUT_MS,
    signal,
  });
  const lines = result.stdout.split("\n").map((line) => line.trim());
  if (!lines.includes("end")) {
    throw new GpuMachineSshError(`${machine.name} did not report what runs there.`);
  }
  const named = (kind: string) =>
    lines.filter((line) => line.startsWith(`${kind}=`)).map((line) => line.slice(kind.length + 1));
  return { jobs: named("job"), commands: named("command") };
}

/** Whether a job or command id belongs to a task or its sub-agents. */
export function isOfTask(id: string, rootTaskId: string): boolean {
  return id.startsWith(`${createJobId(rootTaskId, "job").split("-")[0]}-`);
}

const LIST_JOBS_SCRIPT = `
cd "$base/.cowork/jobs" 2>/dev/null || exit 0
ls -1t | grep "^$1-" | head -n 20
`;

/** The ids of the jobs a task (with its sub-agents) started on a machine, newest first. */
export async function listJobIds(
  run: RemoteRunner,
  machine: GpuMachine,
  rootTaskId: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const prefix = createJobId(rootTaskId, "job").split("-")[0];
  const result = await run(machine, machineScript(machine, LIST_JOBS_SCRIPT, [prefix]), {
    timeoutMs: QUICK_TIMEOUT_MS,
    signal,
  });
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(isGpuJobId);
}
