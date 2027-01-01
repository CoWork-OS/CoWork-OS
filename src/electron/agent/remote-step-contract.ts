/**
 * Plan steps whose work happens on a GPU machine over SSH, also as a render job of the Studio. The files they make stay there, so a
 * local write must not be required, but they are not read-only steps either: with the reason
 * "analysis_or_readonly_step" the model refused to create the files it was asked for.
 * This decides only how the step is described. Tool policy, approvals and role limits still apply.
 */
import type { PlanStep } from "../../shared/types";
import {
  isGpuRentalToolName,
  isGpuToolName,
  type GpuRentalToolName,
  type GpuToolName,
} from "../../shared/gpu-machines";
import { isStudioToolName, type StudioToolName } from "../studio/tools";
import {
  descriptionHasDiscoveryIntent,
  descriptionHasWriteIntent,
  isReadOnlyInspectionStep,
  stripNegatedClauses,
} from "./step-contract";

export const REMOTE_ACTION_CONTRACT_REASON = "remote_machine_action_required";

/** What the model reads as the mode of such a step, in place of "analysis_only". */
export const REMOTE_ACTION_MODE_LABEL = "remote_action";

export const REMOTE_ACTION_CONTRACT_NOTE =
  `\n- This step does its work on the remote machine, through the gpu_* tools. It is not read-only: ` +
  `create, change and run there what the step asks for. The files it names are on that machine. ` +
  `No local file is expected as proof, so do not write a local copy instead.`;

/** The tools that change or run something on the machine. The others look, wait or fetch. */
const REMOTE_ACTION_TOOLS: ReadonlySet<string> = new Set<
  GpuToolName | GpuRentalToolName | StudioToolName
>([
  "gpu_run_command",
  "gpu_upload",
  "gpu_job_start",
  "gpu_job_stop",
  "gpu_rent",
  "gpu_rental_extend",
  "gpu_end_rental",
  "studio_job_start",
  "studio_job_stop",
]);

const isRemoteTool = (name: string) =>
  isGpuToolName(name) || isGpuRentalToolName(name) || name.startsWith("studio_job_");

// "List the frames", "Verify golet.cu exists": looking, even when a later word names a write.
const LEADING_LOOK_REGEX =
  /^\W*(?:verify|confirm|validate|check|inspect|list|show|display|print|report|review|read|compare|query|monitor|watch|wait)\b/;

// An instruction at the start of a clause ("check the driver, then compile golet.cu"), not a
// noun ("check the encoder and build versions").
const ACTION_CLAUSE_REGEX =
  /(?:^|[.;,:]\s+|\b(?:and|then)\s+)(?:create|write|save|generate|produce|make|implement|edit|replace|delete|remove|install|configure|set\s+up|compile|build|run|execute|launch|start|stop|test|benchmark|render|train|encode|upload|copy|move|update|fix)\b(?!\s*(?:[,.;:]|$|(?:and|or)\b|(?:dates?|errors?|files?|folders?|history|logs?|options?|outputs?|results?|scripts?|settings?|stat(?:e|us)|times?|tools?|versions?)\b))/;

/** The step only looks at the machine: it reads, lists or checks and is told to do nothing else. */
function onlyLooks(description: string): boolean {
  const text = stripNegatedClauses(description.toLowerCase()).trim();
  if (ACTION_CLAUSE_REGEX.test(text)) return false;
  return (
    LEADING_LOOK_REGEX.test(text) ||
    isReadOnlyInspectionStep(description) ||
    descriptionHasDiscoveryIntent(description)
  );
}

/**
 * Whether a work step acts on a GPU machine and leaves its files there. `requiredTools` are the
 * available tools the plan requires. The caller rules out checks and read-only requests.
 */
export function isRemoteMachineActionStep(
  step: Pick<PlanStep, "description" | "outputs">,
  requiredTools: Iterable<string>,
): boolean {
  // What an agent tells the rest of a film's crew makes no file here.
  const tools = Array.from(requiredTools).filter(
    (name) => isRemoteTool(name) || !isStudioToolName(name),
  );
  const gpuTools = tools.filter(isRemoteTool);
  const description = String(step.description || "");
  if (gpuTools.length === 0 || step.outputs?.length || onlyLooks(description)) return false;
  // A plan that does not say which local files the step makes may still want one.
  if (
    step.outputs === undefined &&
    (gpuTools.length < tools.length ||
      gpuTools.includes("gpu_download") ||
      /\b(?:download(?:ed|s)?|local(?:ly)?|workspace)\b/i.test(description))
  ) {
    return false;
  }
  if (gpuTools.some((name) => REMOTE_ACTION_TOOLS.has(name))) return true;
  const text = stripNegatedClauses(description.toLowerCase()).trim();
  return ACTION_CLAUSE_REGEX.test(text) || descriptionHasWriteIntent(text);
}
