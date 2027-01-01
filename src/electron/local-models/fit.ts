/** Whether a model fits in this computer's memory, and with how much context. */
import type { Hardware } from "./hardware";

/**
 * CoWork's instructions and tools alone take a good part of 16,384 tokens, so a model that can't
 * keep at least twice that in view is of no use to an agent.
 */
export const MIN_CONTEXT_TOKENS = 32_768;
export const CONTEXT_STEPS = [131_072, 65_536, MIN_CONTEXT_TOKENS] as const;

export interface ModelMemory {
  /** Size of the weights, which are in memory as a whole. */
  sizeBytes: number;
  /** The longest context its maker supports. */
  maxContextTokens: number;
  /** Memory for each token kept in view, and what the engine needs besides. Both were measured. */
  bytesPerContextToken: number;
  overheadBytes: number;
}

export function memoryNeeded(model: ModelMemory, contextTokens: number): number {
  return Math.ceil(
    model.sizeBytes + model.overheadBytes + model.bytesPerContextToken * contextTokens,
  );
}

/** The longest context that fits, or null when not even the shortest usable one does. */
export function contextThatFits(
  model: ModelMemory,
  hardware: Pick<Hardware, "modelMemoryBytes">,
): number | null {
  return (
    CONTEXT_STEPS.find(
      (tokens) =>
        tokens <= model.maxContextTokens &&
        memoryNeeded(model, tokens) <= hardware.modelMemoryBytes,
    ) ?? null
  );
}

/**
 * The first model that fits with room for longer work, or else the first that fits at all. The
 * catalogue lists the best choice first, but one that only just fits is no good default.
 */
export function recommend<T extends ModelMemory>(
  models: readonly T[],
  hardware: Pick<Hardware, "modelMemoryBytes">,
): T | null {
  const fits = (least: number) =>
    models.find((model) => (contextThatFits(model, hardware) ?? 0) >= least);
  return fits(2 * MIN_CONTEXT_TOKENS) ?? fits(MIN_CONTEXT_TOKENS) ?? null;
}
