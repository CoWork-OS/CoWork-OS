import path from "path";
import type { PlanStep } from "../../shared/types";
import { IMAGE_FILE_EXTENSION_REGEX } from "./executor-helpers";
import { extractArtifactPathCandidates } from "./step-contract";

/**
 * Whether every file a step names, apart from the ones it writes, is an image. False when it
 * names no file: nothing then says what it reads.
 */
export function stepReadsOnlyImages(step: Pick<PlanStep, "description" | "outputs">): boolean {
  // The plan and the description can spell the same output differently ("/app/a.py", "a.py").
  const outputs = new Set((step.outputs ?? []).map((output) => path.basename(output)));
  const inputs = extractArtifactPathCandidates(String(step.description || "")).filter(
    (candidate) => !outputs.has(path.basename(candidate)),
  );
  return inputs.length > 0 && inputs.every((input) => IMAGE_FILE_EXTENSION_REGEX.test(input));
}
