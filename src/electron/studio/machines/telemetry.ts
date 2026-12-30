/**
 * Live readings of the person's machines: how much each card works, memory, temperature, disk and
 * whether anything runs. While a page shows machines, one connection per machine stays open and
 * prints a sample every few seconds; otherwise only machines that cost money or have work get a
 * short look every minute.
 *
 * A value a card does not report stays null. "Idle" is said only of a machine whose cards all
 * reported a load, because a wrong "idle" makes people end machines that still work.
 */
import type { GpuMachine } from "../../../shared/gpu-machines";
import type { StudioGpuSample, StudioMachine } from "../../../shared/studio";
import type { SSHHostKeyScanResult } from "../../../shared/types";
import { GpuMachineSshError, machineScript, type RemoteRunner } from "../../gpu-machines/ssh";
import { createLogger } from "../../utils/logger";

const log = createLogger("StudioMachines");

const STREAM_SECONDS = 5;
/** A stream ends by itself after an hour, so that a lost one does not run on the machine for days. */
const STREAM_SAMPLES = 3_600 / STREAM_SECONDS;
const STREAM_TIMEOUT_MS = 75 * 60_000;
/** A stream that printed nothing for this long is given up and opened again. */
const STREAM_SILENT_MS = 45_000;
const READ_TIMEOUT_MS = 45_000;
const POLL_MS = 60_000;
const BACKOFF_MS = [15_000, 30_000, 60_000, 120_000, 300_000];
const HISTORY = 60;
/** A card that draws nothing still shows a few percent now and then. */
export const BUSY_PERCENT = 5;
export const IDLE_AFTER_MS = 10 * 60_000;
/** Nobody knows what a machine did in a longer gap between two samples. */
const LONGEST_GAP_MS = 3.5 * 60_000;

export interface MachineSample {
  /** Null when the machine has cards but could not read them. Empty when it has none. */
  gpus: StudioGpuSample[] | null;
  /** Jobs and commands CoWork started there, by whichever part, that run now. */
  jobs: number;
  cpuCount?: number;
  /** Processors at work: the system's load, or in a container what the container itself uses. */
  load1?: number;
  /** A container that does not say how much its processors work. */
  loadUnknown?: boolean;
  memoryTotalMb?: number;
  memoryUsedMb?: number;
  diskFreeGb?: number;
  os?: string;
  tools: string[];
}

// In a container /proc/loadavg and nproc speak of the whole computer, with everyone else's work on
// it. There the container's own counter is read twice, a second apart. A container is told by its
// marks, or by a first process that is not the system's own.
const SAMPLE_SCRIPT = `
interval="$1"; count="$2"
[ -d "$base" ] || base="$HOME"
limit=""; command -v timeout >/dev/null 2>&1 && limit="timeout 15"
boot=$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)
echo "os=$( (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || uname -s)"
container=""
if [ -f /.dockerenv ] || [ -f /run/.containerenv ]; then container=1
elif [ -r /proc/1/comm ]; then
  case "$(cat /proc/1/comm)" in systemd|init|openrc-init|runit) ;; *) container=1 ;; esac
fi
cgroup=/sys/fs/cgroup
cpu_used() { # microseconds
  if [ -r "$cgroup/cpu.stat" ] && grep -q '^usage_usec ' "$cgroup/cpu.stat"; then
    awk '/^usage_usec / {printf "%.0f", $2}' "$cgroup/cpu.stat"
  elif [ -r "$cgroup/cpuacct/cpuacct.usage" ]; then
    awk '{printf "%.0f", $1/1000}' "$cgroup/cpuacct/cpuacct.usage"
  fi
}
cpus=$(nproc 2>/dev/null)
if [ -n "$container" ]; then
  share=$(awk '$1 != "max" && $2 > 0 {printf "%.0f", ($1/$2 < 1) ? 1 : $1/$2}' "$cgroup/cpu.max" 2>/dev/null)
  if [ -z "$share" ] && [ -r "$cgroup/cpu/cpu.cfs_quota_us" ]; then
    share=$(cat "$cgroup/cpu/cpu.cfs_quota_us" "$cgroup/cpu/cpu.cfs_period_us" 2>/dev/null |
      awk 'NR==1 {quota=$1} NR==2 && quota > 0 {printf "%.0f", (quota/$1 < 1) ? 1 : quota/$1}')
  fi
  cpus="\${share:-$cpus}"
fi
echo "cpus=$cpus"
for tool in nvcc gcc cmake git python3 uv ffmpeg blender docker rsync; do
  if command -v "$tool" >/dev/null 2>&1; then echo "tool=$tool"; fi
done
if ldconfig -p 2>/dev/null | grep -q libnvoptix; then echo "tool=optix"; fi
running_jobs() {
  running=0
  for job in "$base"/.cowork/jobs/*/; do
    [ -f "\${job}pid" ] && [ ! -f "\${job}exit" ] || continue
    [ "$(cat "\${job}boot" 2>/dev/null)" = "$boot" ] || continue
    kill -0 "$(cat "\${job}pid")" 2>/dev/null && running=$((running + 1))
  done
  for file in "$base"/.cowork/jobs/*.pid; do
    [ -s "$file" ] && kill -0 "$(cat "$file")" 2>/dev/null && running=$((running + 1))
  done
  echo "jobs=$running"
}
done=0
while :; do
  if [ -n "$container" ]; then
    before=$(cpu_used); sleep 1; after=$(cpu_used)
    if [ -n "$before" ] && [ -n "$after" ]; then
      echo "load=$(awk -v a="$before" -v b="$after" 'BEGIN {printf "%.2f", (b-a)/1000000}')"
    else echo "load=unknown"; fi
  elif [ -r /proc/loadavg ]; then read -r load rest </proc/loadavg; echo "load=$load"; fi
  awk '/^MemTotal/ {print "memory=" int($2/1024)} /^MemAvailable/ {print "available=" int($2/1024)}' /proc/meminfo 2>/dev/null
  echo "disk=$(df -Pk "$base" 2>/dev/null | awk 'NR==2 {print int($4/1048576)}')"
  running_jobs
  if ! command -v nvidia-smi >/dev/null 2>&1; then echo "cards=none"
  elif cards=$($limit nvidia-smi --query-gpu=index,name,memory.total,memory.used,utilization.gpu,temperature.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null); then
    echo "cards=read"; printf '%s\\n' "$cards" | sed 's/^/gpu=/'
  else echo "cards=failed"; fi
  echo "sample=end" || exit 0
  done=$((done + 1))
  if [ "$count" -gt 0 ] && [ "$done" -ge "$count" ]; then exit 0; fi
  sleep "$interval"
done
`;

/** A number a card reported, or null for "[N/A]", "[Not Supported]" and the like. */
const reading = (value: string | undefined): number | null =>
  value !== undefined && /^\d{1,9}(?:\.\d{1,6})?$/.test(value) ? Number(value) : null;

function parseCard(value: string): StudioGpuSample | null {
  const parts = value.split(",").map((part) => part.trim());
  if (parts.length < 7) return null;
  // Counted from the end, so that a comma in a name does no harm.
  const [total, used, utilization, temperature, power] = parts.slice(-5).map(reading);
  const index = reading(parts[0]);
  const name = parts.slice(1, -5).join(", ").slice(0, 80);
  if (index === null || !Number.isInteger(index) || !name) return null;
  return {
    index,
    name,
    // Cards that share the machine's memory report none of their own.
    memoryTotalMb: total ?? 0,
    memoryUsedMb: used ?? 0,
    utilization: utilization === null ? null : Math.min(100, utilization),
    temperatureC: temperature,
    powerW: power,
  };
}

/** Collects the lines of the sample script; `line` answers with a sample when one is complete. */
export class SampleReader {
  private os?: string;
  private cpuCount?: number;
  private readonly tools: string[] = [];
  private fields = new Map<string, string>();
  private cards: StudioGpuSample[] = [];

  line(text: string): MachineSample | null {
    const at = text.indexOf("=");
    if (at < 1) return null;
    const key = text.slice(0, at);
    const value = text.slice(at + 1).trim();
    if (key === "os") this.os = value.slice(0, 120) || undefined;
    else if (key === "cpus") this.cpuCount = reading(value) || undefined;
    else if (key === "tool") {
      if (this.tools.length < 40) this.tools.push(value.slice(0, 40));
    } else if (key === "gpu") {
      const card = parseCard(value);
      if (card && this.cards.length < 64) this.cards.push(card);
    } else if (key === "sample") return this.finish();
    else if (this.fields.size < 20) this.fields.set(key, value);
    return null;
  }

  private finish(): MachineSample {
    const { fields, cards } = this;
    this.fields = new Map();
    this.cards = [];
    const number = (key: string) => reading(fields.get(key)) ?? undefined;
    const total = number("memory");
    const available = number("available");
    const state = fields.get("cards");
    const gpus = state === "none" ? [] : state === "read" && cards.length > 0 ? cards : null;
    return {
      gpus,
      jobs: number("jobs") ?? 0,
      tools: this.tools.slice(),
      os: this.os,
      cpuCount: this.cpuCount,
      load1: number("load"),
      ...(fields.get("load") === "unknown" ? { loadUnknown: true } : {}),
      memoryTotalMb: total,
      memoryUsedMb: total !== undefined && available !== undefined ? total - available : undefined,
      diskFreeGb: number("disk"),
    };
  }
}

/** True: something works. False: every card reported that it does not. Null: not known. */
export function isSampleBusy(sample: MachineSample): boolean | null {
  if (sample.jobs > 0) return true;
  if (sample.gpus?.some((gpu) => gpu.utilization !== null && gpu.utilization >= BUSY_PERCENT)) {
    return true;
  }
  // A simulation on the processors leaves the cards alone, and is work all the same.
  if (sample.load1 !== undefined && sample.load1 >= Math.max(1, (sample.cpuCount ?? 1) * 0.2)) {
    return true;
  }
  if (sample.loadUnknown) return null;
  if (!sample.gpus?.length || sample.gpus.some((gpu) => gpu.utilization === null)) return null;
  return false;
}

interface Watched {
  /** Changes with anything that decides which computer is reached. */
  address: string;
  sample?: MachineSample;
  sampleAt?: number;
  reachable: StudioMachine["reachable"];
  error?: string;
  failingSince?: number;
  review?: StudioMachine["hostKeyReview"];
  /** The key the machine presented, waiting for the person's decision. */
  scanned?: SSHHostKeyScanResult;
  history: Array<number | null>;
  quietSince?: number;
  lastBusyAt?: number;
  failures: number;
  nextAt: number;
  active?: {
    kind: "stream" | "read";
    startedAt: number;
    stop: AbortController;
    done: Promise<void>;
  };
}

export interface TelemetryDeps {
  run: RemoteRunner;
  scanHostKey: (machine: GpuMachine) => Promise<SSHHostKeyScanResult>;
  listMachines: () => GpuMachine[];
  trustHostKey: (id: string, publicKey: string) => void;
  now: () => number;
  /** Costs money or has open work, so it is looked at with no page open too. */
  mattersNow: (machine: GpuMachine) => boolean;
  /** The Studio runs or follows a job there. */
  hasOpenJobs: (machineId: string) => boolean;
  /** `important`: reachable, idle or trusted changed, and not only a number. */
  onChange: (important: boolean) => void;
}

export type TelemetryView = Pick<
  StudioMachine,
  | "reachable"
  | "error"
  | "hostKeyReview"
  | "checkedAt"
  | "gpus"
  | "history"
  | "cpuCount"
  | "load1"
  | "memoryTotalMb"
  | "memoryUsedMb"
  | "diskFreeGb"
  | "os"
  | "tools"
  | "idleSince"
> & { jobs: number; failingSince?: number };

const addressKey = (machine: GpuMachine) =>
  JSON.stringify([machine.host, machine.port, machine.user, machine.identityFile, machine.hostKey]);

export class MachineTelemetry {
  private readonly machines = new Map<string, Watched>();
  private watched = false;
  private closed = false;

  constructor(private readonly deps: TelemetryDeps) {}

  setWatched(watched: boolean): void {
    if (this.watched === watched) return;
    this.watched = watched;
    this.tick();
  }

  /** Starts what is due and ends what is no longer wanted. Called every few seconds. */
  tick(): void {
    if (this.closed) return;
    const now = this.deps.now();
    const machines = this.deps.listMachines();
    const known = new Set(machines.map((machine) => machine.id));
    for (const [id, state] of this.machines) {
      if (known.has(id)) continue;
      state.active?.stop.abort();
      this.machines.delete(id);
    }
    for (const machine of machines) {
      const state = this.state(machine);
      const { active } = state;
      if (active) {
        const heard = Math.max(active.startedAt, state.sampleAt ?? 0);
        if (active.kind !== "stream") continue;
        if (!this.watched) active.stop.abort();
        else if (now - heard > STREAM_SILENT_MS) {
          active.stop.abort();
          this.failed(machine, state, new GpuMachineSshError(`${machine.name} went silent.`));
        }
        continue;
      }
      // Watching a project switches a healthy host to live readings immediately. A failed
      // connection still observes its retry delay, even if the person switches projects.
      if (now < state.nextAt && (!this.watched || state.failures > 0)) continue;
      if (this.watched) this.open(machine, state, "stream");
      else if (this.deps.mattersNow(machine)) this.open(machine, state, "read");
    }
  }

  /** Reads one machine now, however long it has not answered. Never rejects. */
  async check(machine: GpuMachine): Promise<void> {
    const state = this.state(machine);
    const fresh = state.sampleAt !== undefined && this.deps.now() - state.sampleAt < 10_000;
    if (state.active?.kind === "stream") {
      if (fresh && state.failures === 0) return;
      state.active.stop.abort();
      await state.active.done;
    }
    if (this.closed) return;
    // The key may have been changed or accepted in a terminal meanwhile.
    state.scanned = undefined;
    state.review = undefined;
    if (!state.active) this.open(machine, state, "read", true);
    await state.active?.done;
  }

  /** Trusts the key the last check really read; the window can only name its fingerprint. */
  async trust(machine: GpuMachine, fingerprint: string): Promise<void> {
    const state = this.state(machine);
    if (!state.scanned || state.scanned.fingerprint !== fingerprint) {
      throw new Error("Check the connection again before trusting this key.");
    }
    this.deps.trustHostKey(machine.id, state.scanned.publicKey);
    const trusted = this.deps.listMachines().find((entry) => entry.id === machine.id);
    if (trusted) await this.check(trusted);
  }

  view(machine: GpuMachine): TelemetryView {
    const state = this.state(machine);
    const { sample } = state;
    const silent = state.reachable !== "yes";
    const idle =
      state.quietSince !== undefined &&
      !silent &&
      (state.sampleAt ?? 0) - state.quietSince >= IDLE_AFTER_MS &&
      !this.deps.hasOpenJobs(machine.id);
    return {
      reachable: state.reachable,
      error: state.error,
      hostKeyReview: state.review,
      checkedAt: state.sampleAt,
      // Of a machine that does not answer, the cards are known but not what they do.
      gpus: (sample?.gpus ?? []).map((gpu) =>
        silent ? { ...gpu, utilization: null, temperatureC: null, powerW: null } : { ...gpu },
      ),
      history: state.history.slice(),
      cpuCount: sample?.cpuCount,
      load1: silent ? undefined : sample?.load1,
      memoryTotalMb: sample?.memoryTotalMb,
      memoryUsedMb: silent ? undefined : sample?.memoryUsedMb,
      diskFreeGb: sample?.diskFreeGb,
      os: sample?.os,
      tools: sample?.tools ?? [],
      jobs: silent ? 0 : (sample?.jobs ?? 0),
      ...(idle ? { idleSince: state.quietSince } : {}),
      ...(state.failingSince === undefined ? {} : { failingSince: state.failingSince }),
    };
  }

  lastBusyAt(machineId: string): number | undefined {
    return this.machines.get(machineId)?.lastBusyAt;
  }

  /** When a reading last said clearly that nothing works there; absent when the last one didn't. */
  idleAt(machineId: string): number | undefined {
    const state = this.machines.get(machineId);
    if (!state?.sample || state.reachable !== "yes" || state.failures > 0) return undefined;
    return isSampleBusy(state.sample) === false ? state.sampleAt : undefined;
  }

  /** A job ran there at that time, as another part of the Studio knows. */
  noteBusy(machine: GpuMachine, at: number): void {
    const state = this.state(machine);
    state.lastBusyAt = Math.max(state.lastBusyAt ?? 0, at);
    if (state.quietSince !== undefined && state.quietSince < at) state.quietSince = undefined;
  }

  async close(): Promise<void> {
    this.closed = true;
    const open = [...this.machines.values()].flatMap((state) => state.active ?? []);
    for (const active of open) active.stop.abort();
    await Promise.all(open.map((active) => active.done));
  }

  private state(machine: GpuMachine): Watched {
    const address = addressKey(machine);
    const existing = this.machines.get(machine.id);
    if (existing?.address === address) return existing;
    // Another address or key: nothing known about the old one says anything about it.
    existing?.active?.stop.abort();
    const state: Watched = { address, reachable: "unknown", history: [], failures: 0, nextAt: 0 };
    this.machines.set(machine.id, state);
    return state;
  }

  private open(
    machine: GpuMachine,
    state: Watched,
    kind: "stream" | "read",
    byPerson = false,
  ): void {
    const stop = new AbortController();
    const startedAt = this.deps.now();
    let samples = 0;
    const read = async () => {
      const reader = new SampleReader();
      const count = kind === "stream" ? STREAM_SAMPLES : 1;
      const result = await this.deps.run(
        machine,
        machineScript(machine, SAMPLE_SCRIPT, [String(STREAM_SECONDS), String(count)]),
        {
          timeoutMs: kind === "stream" ? STREAM_TIMEOUT_MS : READ_TIMEOUT_MS,
          signal: stop.signal,
          onStdout: async (stdout) => {
            stdout.setEncoding("utf8");
            let rest = "";
            for await (const chunk of stdout) {
              const lines = (rest + String(chunk)).slice(-256 * 1024).split("\n");
              rest = lines.pop() ?? "";
              for (const line of lines) {
                const sample = reader.line(line);
                if (!sample || stop.signal.aborted) continue;
                samples += 1;
                this.received(machine, state, sample);
              }
            }
          },
        },
      );
      if (samples === 0) {
        const said = result.stderr.trim().split("\n").at(-1)?.slice(0, 200);
        throw new GpuMachineSshError(`${machine.name} gave no reading${said ? `: ${said}` : "."}`);
      }
    };
    const done = read()
      .then(
        () => {
          state.nextAt = kind === "stream" ? 0 : startedAt + POLL_MS;
        },
        async (error: unknown) => {
          if (stop.signal.aborted) return;
          await this.explain(machine, state, error);
          this.failed(machine, state, error, byPerson);
        },
      )
      .catch((error) => log.error("A machine reading failed:", error))
      .finally(() => {
        if (state.active?.stop === stop) state.active = undefined;
      });
    state.active = { kind, startedAt, stop, done };
  }

  private received(machine: GpuMachine, state: Watched, sample: MachineSample): void {
    const now = this.deps.now();
    const before = this.view(machine);
    if (state.sampleAt !== undefined && now - state.sampleAt > LONGEST_GAP_MS) {
      state.quietSince = undefined;
    }
    state.sample = sample;
    state.sampleAt = now;
    state.reachable = "yes";
    state.error = undefined;
    state.review = undefined;
    state.scanned = undefined;
    state.failures = 0;
    state.failingSince = undefined;
    const loads = (sample.gpus ?? []).flatMap((gpu) => gpu.utilization ?? []);
    this.remember(
      state,
      loads.length > 0 ? loads.reduce((sum, load) => sum + load, 0) / loads.length : null,
    );
    const busy = isSampleBusy(sample);
    if (busy || this.deps.hasOpenJobs(machine.id)) {
      state.lastBusyAt = now;
      state.quietSince = undefined;
    } else if (busy === null) state.quietSince = undefined;
    else state.quietSince ??= now;
    const after = this.view(machine);
    this.deps.onChange(
      before.reachable !== after.reachable || before.idleSince !== after.idleSince,
    );
  }

  /** A key that is not trusted: reads the one the machine shows, for the person to compare. */
  private async explain(machine: GpuMachine, state: Watched, error: unknown): Promise<void> {
    const issue = error instanceof GpuMachineSshError ? error.hostKeyIssue : undefined;
    if (!issue) {
      state.review = undefined;
      state.scanned = undefined;
      return;
    }
    if (state.scanned) return;
    state.review = { issue };
    try {
      const key = await this.deps.scanHostKey(machine);
      state.scanned = key;
      state.review = { issue, keyType: key.keyType, fingerprint: key.fingerprint };
    } catch (scanError) {
      log.warn(`Could not read the host key of ${machine.name}:`, scanError);
    }
  }

  private failed(machine: GpuMachine, state: Watched, error: unknown, byPerson = false): void {
    const now = this.deps.now();
    state.failures += 1;
    state.failingSince ??= now;
    state.quietSince = undefined;
    this.remember(state, null);
    const longest = state.review
      ? BACKOFF_MS[BACKOFF_MS.length - 1]
      : BACKOFF_MS[Math.min(state.failures, BACKOFF_MS.length) - 1];
    state.nextAt = now + longest;
    // One lost connection is common and says nothing yet about a machine that just answered.
    const tolerated = state.reachable === "yes" && state.failures < 2 && !byPerson;
    if (tolerated && !state.review) return;
    const before = state.reachable;
    state.reachable = state.review ? "needs_trust" : "no";
    state.error = error instanceof Error ? error.message : String(error);
    this.deps.onChange(before !== state.reachable);
  }

  private remember(state: Watched, load: number | null): void {
    state.history.push(load === null ? null : Math.round(load));
    if (state.history.length > HISTORY) state.history.splice(0, state.history.length - HISTORY);
  }
}
