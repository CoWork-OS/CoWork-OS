/**
 * When the GPU machine tools are offered, and how long one call may take. They exist only for a
 * person who added a machine, so the words can be broad: offering them costs a few lines of prompt,
 * and every use still asks the person first.
 */
import {
  GPU_TRANSFER_TIMEOUT_MS,
  MAX_GPU_RUN_SECONDS,
  type GpuRentalToolName,
  type GpuToolName,
} from "../../shared/gpu-machines";

// "_" is a word character, so the tool names are matched on their own.
const GPU_INTENT_PATTERN =
  /\bgpus?\b|\bgpu_\w+|\bcuda\b|\boptix\b|\bnvidia\b|\b(?:h|a|b|l)\d{2,3}s?\b|\bssh\b|\blambda\b|\brunpod\b|\bvast\.?ai\b|\bcoreweave\b|\bpaperspace\b|\b(?:remote|cloud|rented) (?:machine|server|box|instance|compute|computer)s?\b|\bpath[- ]?trac(?:er|ing|ed)\b|\bray[- ]?trac(?:er|ing|ed)\b|\brender(?:s|er|ed|ing)?\b|\bfine[- ]?tun(?:e|ed|ing)\b|\btrain(?:ing)? (?:a|an|the|my|our)\b|\b(?:physics|fluid|cloth|smoke) (?:simulation|solver)s?\b/i;

export function hasGpuMachineIntent(text: string): boolean {
  return GPU_INTENT_PATTERN.test(text || "");
}

/** Waiting for a machine to start, or for the provider to confirm that it is gone. */
export const GPU_RENTAL_WAIT_MS = 10 * 60_000;

/**
 * How long one call may take: the first one can wait for the person's consent, then the tool
 * ends by its own limit. The surrounding step limit still applies.
 */
export function gpuToolTimeoutMs(
  toolName: GpuToolName | GpuRentalToolName,
  input: { timeout_seconds?: unknown } | null | undefined,
  consentMs: number,
): number {
  if (["gpu_upload", "gpu_download", "gpu_preview"].includes(toolName)) {
    return consentMs + GPU_TRANSFER_TIMEOUT_MS + 60_000;
  }
  if (toolName === "gpu_run_command") {
    const asked = Number(input?.timeout_seconds);
    const seconds =
      Number.isFinite(asked) && asked > 0 ? Math.min(asked, MAX_GPU_RUN_SECONDS) : 120;
    return consentMs + (seconds + 90) * 1000;
  }
  if (["gpu_rent", "gpu_rental_status", "gpu_end_rental"].includes(toolName)) {
    // The machine is looked at, or the price read again, before and after the wait.
    return consentMs + GPU_RENTAL_WAIT_MS + 4 * 60_000;
  }
  if (toolName === "gpu_job_wait") return consentMs + 12 * 60_000;
  return consentMs + 3 * 60_000;
}
