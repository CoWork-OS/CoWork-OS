/**
 * The engine and the models CoWork downloads and runs itself. A model is offered only when our
 * tool-use test was recorded as passed for exactly this file on exactly this engine:
 * `node scripts/qa/local-model-tool-use.mjs` runs it and writes tool-use-results.json.
 */
import { ENGINE_BUILDS, ENGINE_VERSION, REVIEWED_MODELS } from "./reviewed-models";
import type { EngineBuild, ReviewedModel } from "./reviewed-models";
import type { Hardware } from "./hardware";
import results from "./tool-use-results.json";

export { ENGINE_VERSION };
export type { EngineBuild };

export interface ToolUseResult {
  engine: string;
  sha256: string;
  /** The day of the test, as 2026-12-31. */
  date: string;
  /** The computer it ran on, for example "Apple M3 Max, 128 GB". */
  computer: string;
  passed: number;
  total: number;
  /** Set by the test itself: every case that must pass did, and enough of the others. */
  isPass: boolean;
  /** Passed and total runs of each case. */
  cases: Record<string, string>;
  /** How long the whole test took, which says how quick the model is on that computer. */
  minutes: number;
  /** What the engine took besides the weights, by tokens of context. */
  memoryBesidesWeights: Record<string, number>;
}

export interface LocalModelEntry extends ReviewedModel {
  test: ToolUseResult;
}

/** The reviewed models that have a recorded pass, in the same order. */
export function modelsThatPassed(
  models: readonly ReviewedModel[],
  recorded: Readonly<Record<string, ToolUseResult | undefined>>,
  engine: string,
): LocalModelEntry[] {
  return models.flatMap((model) => {
    const test = recorded[model.id];
    return test?.isPass && test.sha256 === model.sha256 && test.engine === engine
      ? [{ ...model, test }]
      : [];
  });
}

export const LOCAL_MODEL_CATALOGUE: readonly LocalModelEntry[] = modelsThatPassed(
  REVIEWED_MODELS,
  results as Record<string, ToolUseResult>,
  ENGINE_VERSION,
);

export const findLocalModel = (id: string): LocalModelEntry | undefined =>
  LOCAL_MODEL_CATALOGUE.find((model) => model.id === id);

/** The engine for this computer, or null when none was tested on such a computer. */
export function engineBuildFor(hardware: Pick<Hardware, "platform" | "arch">): EngineBuild | null {
  return ENGINE_BUILDS[`${hardware.platform}-${hardware.arch}`] ?? null;
}
