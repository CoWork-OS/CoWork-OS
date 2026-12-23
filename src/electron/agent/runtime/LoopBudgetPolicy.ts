export type LoopBudgetStopReason =
  | "max_iterations"
  | "max_llm_calls"
  | "max_recovered_responses"
  | "max_repeated_iterations";

export interface StepLoopBudget {
  maxIterations: number;
  maxLlmCalls: number;
  maxRecoveredResponses: number;
  maxRepeatedIterations: number;
  maxContextRecoveries: number;
  maxMaxTokenRecoveries: number;
}

export function defaultStepLoopBudget(): StepLoopBudget {
  return {
    maxIterations: 32,
    maxLlmCalls: 40,
    maxRecoveredResponses: 2,
    maxRepeatedIterations: 6,
    maxContextRecoveries: 2,
    maxMaxTokenRecoveries: 6,
  };
}

/**
 * The budget of a step without a turn limit of its own: it may use every turn the task has.
 * The recovery and repeat limits stay, since they stop a step that is stuck, not a long one.
 */
export function taskWideStepLoopBudget(maxTaskTurns: number): StepLoopBudget {
  const standard = defaultStepLoopBudget();
  return {
    ...standard,
    maxIterations: Math.max(standard.maxIterations, maxTaskTurns),
    maxLlmCalls: Math.max(standard.maxLlmCalls, maxTaskTurns),
  };
}
