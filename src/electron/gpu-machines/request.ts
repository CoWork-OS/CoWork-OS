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

const RENTS = /\b(?:rent(?:s|ed|ing|al)?|spin(?:ning)? up|hire)\b/gi;
const GPU_MACHINE_WORDS =
  /\b(?:gpus?|lambda|runpod|shadeform|(?:h|a|b|l)\d{2,3}s?|gh200|rtx|(?:cloud|remote|render) (?:machine|server|instance|box|computer)s?)\b/gi;
const RENTS_BY_NAME = /\bgpu\b[^.!?\n]{0,40}\bkirala|\bgpu_rent/i;

/** "Rent a Lambda GPU for this render": the person asks for a new machine, not for one they have. */
export function asksToRentGpu(text: string): boolean {
  if (RENTS_BY_NAME.test(text || "")) return true;
  const near = (first: RegExpExecArray, second: RegExpExecArray, limit: number) => {
    const gap = second.index - first.index - first[0].length;
    return gap >= 0 && gap <= limit;
  };
  return (text || "").split(/[.!?\n]/).some((sentence) => {
    const rents = [...sentence.matchAll(RENTS)];
    if (rents.length === 0) return false;
    const machines = [...sentence.matchAll(GPU_MACHINE_WORDS)];
    return rents.some((rent) =>
      machines.some((machine) => near(rent, machine, 80) || near(machine, rent, 40)),
    );
  });
}

/** Whether the person asks for work on a GPU machine, not for a picture from an image model. */
export function requestsGpuMachine(text: string): boolean {
  return RUNS_ON_GPU.test(text) || asksToRentGpu(text) || namesGpuMachine(text);
}
