import { GpuMachineSettingsManager } from "./settings";

/**
 * Words that say where the work runs: "on my GPU machine", "over SSH", "with CUDA". Narrower than
 * `hasGpuMachineIntent`, which also counts "render" on its own.
 */
const RUNS_ON_GPU =
  /\bgpu_\w+|\b(?:cuda|optix)\b|\b(?:over|via|through|using) ssh\b|\bssh (?:ile|üzerinden)|\b(?:my|our)\s+(?:[\w-]+\s+){0,3}gpus?\b|\b(?:on|using|via)\s+(?:[\w-]+\s+){0,4}gpus?\b|\bgpus?\s+(?:machine|server|box|instance|makine)|\bgpu['’]?(?:da|de|lar)|\b(?:remote|cloud|rented) (?:machine|server|box|instance|computer)s?\b/i;

/** Whether the text names a machine from Settings, as in "render it on bilge". */
export function namesGpuMachine(text: string): boolean {
  const lower = text.toLowerCase();
  return GpuMachineSettingsManager.list().some(({ name }) => {
    const wanted = name.trim().toLowerCase();
    if (wanted.length < 3) return false;
    for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) {
      const around = `${lower[at - 1] ?? " "}${lower[at + wanted.length] ?? " "}`;
      if (!/[\p{L}\p{N}_]/u.test(around)) return true;
    }
    return false;
  });
}

/** Whether the person asks for work on a GPU machine, not for a picture from an image model. */
export function requestsGpuMachine(text: string): boolean {
  return RUNS_ON_GPU.test(text) || namesGpuMachine(text);
}
