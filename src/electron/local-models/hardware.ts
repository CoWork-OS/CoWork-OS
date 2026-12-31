/** What this computer can run: its processor, its memory, and how much of it the GPU may use. */
import { execFile } from "node:child_process";
import * as os from "node:os";
import { promisify } from "node:util";

const run = promisify(execFile);
const GIB = 1024 ** 3;

export interface Hardware {
  platform: NodeJS.Platform;
  arch: string;
  /** For example "Apple M3 Max". */
  chip: string;
  memoryBytes: number;
  /** The most memory a model may take here, with room left for the system and other apps. */
  modelMemoryBytes: number;
}

/** `sysctl` output such as "iogpu.wired_limit_mb: 0", as numbers and text by name. */
async function readSysctl(names: string[]): Promise<Record<string, string>> {
  try {
    const { stdout } = await run("/usr/sbin/sysctl", names, { timeout: 5_000 });
    return Object.fromEntries(
      stdout
        .split("\n")
        .map((line) => line.split(/:\s*/, 2))
        .filter((pair): pair is [string, string] => pair.length === 2 && pair[1] !== ""),
    );
  } catch {
    return {};
  }
}

/**
 * Memory a model may take on a Mac with Apple silicon, where the GPU shares the main memory.
 * macOS lets the GPU keep about two thirds of it, or three quarters above 36 GB, unless
 * `iogpu.wired_limit_mb` says otherwise. CoWork, a browser and the system need some as well,
 * so at least 4 GB stays free whatever the GPU may use.
 */
export function appleModelMemory(memoryBytes: number, wiredLimitMb = 0): number {
  const gpuLimit =
    wiredLimitMb > 0
      ? wiredLimitMb * 1024 ** 2
      : memoryBytes * (memoryBytes > 36 * GIB ? 3 / 4 : 2 / 3);
  return Math.max(0, Math.floor(Math.min(gpuLimit, memoryBytes - 4 * GIB)));
}

export async function detectHardware(): Promise<Hardware> {
  const platform = process.platform;
  // A build for Intel that runs under Rosetta still reports the Apple chip in `chip`.
  const arch = process.arch;
  const memoryBytes = os.totalmem();
  const cpu = os.cpus()[0]?.model.trim() || "Unknown processor";
  if (platform !== "darwin") {
    // Not offered yet (see ENGINE_BUILDS), so nothing is promised about its GPU either.
    return { platform, arch, chip: cpu, memoryBytes, modelMemoryBytes: 0 };
  }
  const values = await readSysctl(["machdep.cpu.brand_string", "iogpu.wired_limit_mb"]);
  return {
    platform,
    arch,
    chip: values["machdep.cpu.brand_string"] || cpu,
    memoryBytes,
    modelMemoryBytes: appleModelMemory(memoryBytes, Number(values["iogpu.wired_limit_mb"]) || 0),
  };
}
