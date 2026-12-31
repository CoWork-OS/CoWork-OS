import { RoutineWorkflowRepository } from "../routine-repository-facades";
import { createHash, randomUUID } from "node:crypto";
import { WORKFLOW_REVIEW_LINK_TTL_MS } from "../../../shared/routine-workflow";
import type {
  RoutineWorkflowDefinition,
  RoutineWorkflowNode,
  RoutineWorkflowRunRecord,
  RoutineWorkflowStepRecord,
  WorkflowRiskLevel,
} from "../../../shared/routine-workflow";
import type { AccessProfileId } from "../../../shared/access-profiles";
import type { Routine } from "../types";
import { DEFAULT_WORKFLOW_LIMITS, getWorkflowOperation } from "./catalog";

import { validateRoutineWorkflow } from "./validation";
import {
  evaluateWorkflowComparison,
  evaluateWorkflowComparisonEach,
  lookupWorkflowPath,
  resolveWorkflowInputs,
  workflowInputRoots,
  type WorkflowVariableContext,
} from "./variables";
import type { RoutineStepTextSources } from "./step-agent-config";
import { createMatchTimeBudget, type MatchTimeBudget } from "../../utils/bounded-regex";
import { normalizeToolOutcome } from "../../agent/runtime/tool-outcome";

export interface RoutineWorkflowActionExecutorParams {
  routine: Routine;
  workflow: RoutineWorkflowDefinition;
  node: RoutineWorkflowNode;
  input: Record<string, unknown>;
  runId: string;
  stepId: string;
  /** Nested calls share a step. Keep repeated writes to different items distinct. */
  iterationPath?: number[];
  /** Recheck a durable claim before a queued connector actually sends a request. */
  assertActive?: () => Promise<void>;
  /** Stable receipt key for a top-level Chat delivery. Nested actions share a step ID. */
  deliveryRequestId?: string;
  dryRun: boolean;
  signal: AbortSignal;
  /** Access profile selected by the scheduler for agent-backed actions. */
  accessProfileId?: AccessProfileId;
  /**
   * Where the text substituted into this node's input came from: earlier agent steps (by
   * task), earlier connector, MCP and webhook steps (by operation) and the trigger's payload.
   * A task this node starts is marked with it.
   */
  textFrom?: RoutineStepTextSources;
}

/** A Chat create may have crossed the network, but no provider receipt came back. */
export class WorkflowActionUnconfirmedError extends Error {}
export class WorkflowChatDeliveryUnconfirmedError extends WorkflowActionUnconfirmedError {}

export interface RoutineWorkflowEngineOptions {
  executeAction?: (params: RoutineWorkflowActionExecutorParams) => Promise<Record<string, unknown>>;
  now?: () => number;
  sleep?: (delayMs: number) => Promise<void>;
}

export interface StartWorkflowRunInput {
  routine: Routine;
  workflow: RoutineWorkflowDefinition;
  workflowVersionId: string;
  trigger: Record<string, unknown>;
  eventId?: string;
  idempotencyKey?: string;
  dryRun?: boolean;
  /** Access profile selected by the scheduler for agent-backed actions. */
  accessProfileId?: AccessProfileId;
}

type StoredRunContext = {
  trigger: Record<string, unknown>;
  nodes: Record<string, Record<string, unknown>>;
  approvedStepIds: string[];
  dryRun: boolean;
  executedOperationCount: number;
  approvalWaitMs?: number;
  /** Persisted so recovery/retry cannot lose the scheduler's access boundary. */
  accessProfileId?: AccessProfileId;
};

type ExecutionBudget = {
  deadline: number;
  remaining: number;
  context: StoredRunContext;
  /** Shared by every "matches" check in this execution; see RUN_MATCH_TIME_BUDGET_MS. */
  matchTime: MatchTimeBudget;
};

/**
 * Total time all "matches" checks in one run execution may take. Each check already stops after
 * 50 ms, but a Repeat-for-each runs its children back to back without yielding to the event loop,
 * so 100 slow checks would otherwise hold the main process for 5 s. Ordinary runs use a few ms.
 */
const RUN_MATCH_TIME_BUDGET_MS = 500;

const TERMINAL_STEP_STATUSES = new Set(["completed", "failed", "skipped", "cancelled"]);

export class RoutineWorkflowEngine {
  private readonly running = new Set<string>();
  private readonly activeControllers = new Map<string, Set<AbortController>>();
  private readonly now: () => number;
  private readonly sleep: (delayMs: number) => Promise<void>;

  constructor(
    private readonly repository: RoutineWorkflowRepository,
    private readonly options: RoutineWorkflowEngineOptions = {},
  ) {
    this.now = options.now || (() => Date.now());
    this.sleep =
      options.sleep || ((delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs)));
  }

  async start(input: StartWorkflowRunInput): Promise<RoutineWorkflowRunRecord> {
    const validation = validateRoutineWorkflow(input.workflow, {
      allowIncomplete: Boolean(input.dryRun),
      skipPatternChecks: true,
    });
    if (!validation.valid) {
      throw new Error(
        validation.issues
          .filter((issue) => issue.severity === "error")
          .map((issue) => issue.message)
          .join(" "),
      );
    }

    const run = await this.repository.createRun({
      routineId: input.routine.id,
      workflowVersionId: input.workflowVersionId,
      triggerNodeId: input.workflow.starterNodeId,
      eventId: input.eventId,
      idempotencyKey: input.idempotencyKey,
      context: {
        trigger: structuredClone(input.trigger),
        nodes: { [input.workflow.starterNodeId]: structuredClone(input.trigger) },
        approvedStepIds: [],
        dryRun: Boolean(input.dryRun),
        executedOperationCount: 0,
        ...(input.accessProfileId ? { accessProfileId: input.accessProfileId } : {}),
      } satisfies StoredRunContext,
    });

    if (run.status !== "queued" && run.status !== "running") return run;
    return this.continueRun(input.routine, input.workflow, run.id);
  }

  async continueRun(
    routine: Routine,
    workflow: RoutineWorkflowDefinition,
    runId: string,
  ): Promise<RoutineWorkflowRunRecord> {
    if (this.running.has(runId)) return this.requireRun(runId);
    this.running.add(runId);
    try {
      let run = await this.requireRun(runId);
      if (run.status === "queued") {
        // A restart can land between creating a run and saving the starter.
        // Use the original durable trigger, never a repeated caller's payload.
        await this.repository.initializeSteps(run.id, routine.id, workflow.nodes, {
          nodeId: workflow.starterNodeId,
          trigger: this.getContext(run).trigger,
          startedAt: run.startedAt ?? this.now(),
        });
        run = await this.requireRun(runId);
      }
      if (run.status !== "running") return run;
      const limits = { ...DEFAULT_WORKFLOW_LIMITS, ...workflow.settings };
      const initialContext = this.getContext(run);
      const deadline =
        (run.startedAt || this.now()) +
        limits.maxRunDurationMs +
        (initialContext.approvalWaitMs ?? 0);
      const budget: ExecutionBudget = {
        deadline,
        remaining: Math.max(0, limits.maxStepCount - initialContext.executedOperationCount),
        context: initialContext,
        matchTime: createMatchTimeBudget(RUN_MATCH_TIME_BUDGET_MS),
      };

      while (budget.remaining > 0) {
        run = await this.requireRun(runId);
        if (run.status !== "running") return run;
        if (this.now() > deadline) {
          return (await this.repository.updateRun(runId, {
            status: "failed",
            error: `Workflow exceeded its ${limits.maxRunDurationMs}ms run limit.`,
            finishedAt: this.now(),
          }))!;
        }

        const stepByNode = new Map(
          (await this.repository.listSteps(runId)).map((step) => [step.nodeId, step]),
        );
        // Recovery owns abandoned claims. A concurrent start must wait for the owner.
        if (
          Array.from(stepByNode.values()).some(
            (step) => step.status === "running" || step.status === "retrying",
          )
        ) {
          return run;
        }
        const ready = this.findReadyNodes(workflow, stepByNode);
        if (ready.length === 0) {
          const waiting = Array.from(stepByNode.values()).find(
            (step) => step.status === "waiting_for_approval",
          );
          if (waiting) {
            return (await this.repository.updateRun(runId, { status: "waiting_for_approval" }))!;
          }
          const unfinished = Array.from(stepByNode.values()).filter(
            (step) => !TERMINAL_STEP_STATUSES.has(step.status),
          );
          if (unfinished.length > 0) {
            return (await this.repository.updateRun(runId, {
              status: "failed",
              error:
                "Workflow could not make progress because its graph dependencies are unresolved.",
              finishedAt: this.now(),
            }))!;
          }
          return await this.finishRun(runId, stepByNode);
        }

        for (const candidate of ready) {
          if (candidate.skip) {
            const skipped = await this.repository.updateStep(
              candidate.step.id,
              {
                status: "skipped",
                output: { __port: "skipped" },
                finishedAt: this.now(),
              },
              { expected: candidate.step },
            );
            if (!skipped) return await this.requireRun(runId);
            continue;
          }
          const outcome = await this.executeNode(
            routine,
            workflow,
            runId,
            candidate.node,
            candidate.step,
            budget,
          );
          if ((await this.requireRun(runId)).status === "cancelled")
            return await this.requireRun(runId);
          if (outcome === "waiting_for_approval" || outcome === "changed")
            return await this.requireRun(runId);
          if (outcome === "failed" && candidate.node.onError !== "continue") {
            const failedStep = await this.repository.getStep(candidate.step.id);
            return (await this.repository.updateRun(runId, {
              status: "failed",
              error: failedStep?.error || `${candidate.node.name} failed.`,
              finishedAt: this.now(),
            }))!;
          }
        }
      }

      return (await this.repository.updateRun(runId, {
        status: "failed",
        error: `Workflow exceeded its ${limits.maxStepCount}-step execution limit.`,
        finishedAt: this.now(),
      }))!;
    } finally {
      this.running.delete(runId);
    }
  }

  async respondToApproval(input: {
    routine: Routine;
    workflow: RoutineWorkflowDefinition;
    runId: string;
    stepId: string;
    approved: boolean;
    reviewDigest?: string;
    approvalId?: string;
    linkedReviewUpdatedAt?: number;
  }): Promise<RoutineWorkflowRunRecord> {
    const run = await this.requireRun(input.runId);
    const step = await this.repository.getStep(input.stepId);
    if (input.linkedReviewUpdatedAt !== undefined) {
      // A linked decision is single-use, even when a delivery retry has identical text.
      // Check the persisted time rather than accepting an expiry chosen by the browser.
      if (
        run.status !== "waiting_for_approval" ||
        step?.status !== "waiting_for_approval" ||
        step.runId !== run.id ||
        !step.approvalId ||
        !step.reviewDigest ||
        input.approvalId !== step.approvalId ||
        input.reviewDigest !== step.reviewDigest ||
        input.linkedReviewUpdatedAt !== step.updatedAt ||
        this.now() >= step.updatedAt + WORKFLOW_REVIEW_LINK_TTL_MS
      ) {
        throw new Error(
          "This review link expired or changed. Open Activity for the current review.",
        );
      }
    }
    if (
      run.status !== "waiting_for_approval" ||
      !step ||
      step.runId !== run.id ||
      step.status !== "waiting_for_approval"
    ) {
      // If the client lost the response, a replay of the same accepted decision
      // can read the outcome, but it cannot start the action again.
      if (
        step?.runId === run.id &&
        input.approvalId &&
        step.approvalId === input.approvalId &&
        step.reviewDigest === input.reviewDigest &&
        this.getContext(run).approvedStepIds.includes(step.id) === input.approved &&
        (input.approved || step.error === "User rejected this workflow action.")
      ) {
        return run;
      }
      throw new Error("Workflow approval is no longer pending.");
    }
    if (
      (input.approvalId !== step.approvalId &&
        (input.approvalId !== undefined ||
          (step.operation === "chat.notify" && step.attemptCount > 0))) ||
      (input.reviewDigest !== undefined && input.reviewDigest !== step.reviewDigest)
    ) {
      throw new Error("The action review changed. Reload the current details before responding.");
    }
    const context = this.getContext(run);
    if (!input.approved) {
      const rejected = await this.repository.recordApproval({
        runId: run.id,
        stepId: step.id,
        approvalId: step.approvalId,
        reviewDigest: step.reviewDigest,
        approved: false,
        context,
      });
      if (!rejected) throw new Error("Workflow approval is no longer pending.");
      return rejected;
    }
    if (input.reviewDigest !== step.reviewDigest) {
      throw new Error("The action review changed. Reload the current details before approving.");
    }
    const node = findWorkflowNode(input.workflow.nodes, step.nodeId);
    if (!node || node.operation !== step.operation) {
      throw new Error("The pending approval no longer matches this workflow action.");
    }
    const variableContext: WorkflowVariableContext = {
      trigger: context.trigger,
      nodes: context.nodes,
      run: { id: run.id, routineId: run.routineId },
    };
    const resolvedInput = resolveWorkflowInputs(node.config, variableContext);
    const currentReviewDigest = workflowActionReviewDigest(
      run.id,
      run.routineId,
      run.workflowVersionId,
      node.id,
      node.operation,
      resolvedInput,
    );
    if (!step.reviewDigest || step.reviewDigest !== currentReviewDigest) {
      if (!hasCompleteActionReviewPreview(resolvedInput)) {
        await this.failUnreviewableAction({ run, step, input: resolvedInput });
        return this.requireRun(run.id);
      }
      await this.savePendingActionReview({
        run,
        step,
        input: resolvedInput,
        reviewDigest: currentReviewDigest,
        message: step.reviewDigest
          ? "Action details changed after this review. Inspect the updated details and approve again."
          : "This approval needs a fresh review. Inspect the action details and approve again.",
      });
      return this.requireRun(run.id);
    }
    context.approvedStepIds = Array.from(new Set([...context.approvedStepIds, step.id]));
    context.approvalWaitMs =
      (context.approvalWaitMs ?? 0) + Math.max(0, this.now() - run.updatedAt);
    const approved = await this.repository.recordApproval({
      runId: run.id,
      stepId: step.id,
      approvalId: step.approvalId,
      reviewDigest: step.reviewDigest,
      approved: true,
      context,
    });
    if (!approved) throw new Error("Workflow approval is no longer pending.");
    return this.continueRun(input.routine, input.workflow, run.id);
  }

  async cancel(runId: string): Promise<RoutineWorkflowRunRecord | null> {
    const run = await this.repository.getRun(runId);
    if (
      !run ||
      run.status === "completed" ||
      run.status === "partial_success" ||
      run.status === "failed" ||
      run.status === "cancelled"
    )
      return run;
    const cancelled = await this.repository.updateRun(
      runId,
      { status: "cancelled", finishedAt: this.now() },
      run.status,
    );
    if (cancelled?.status !== "cancelled") return cancelled;
    for (const controller of this.activeControllers.get(runId) || []) {
      controller.abort(new Error("Workflow run was cancelled."));
    }
    for (const step of await this.repository.listSteps(runId)) {
      if (!TERMINAL_STEP_STATUSES.has(step.status)) {
        const interrupted =
          (step.status === "running" || step.status === "retrying") &&
          !this.getContext(run).dryRun &&
          (step.operation === "control.foreach" ||
            getWorkflowOperation(step.operation)?.risk !== "read");
        await this.repository.updateStep(
          step.id,
          {
            status: "cancelled",
            finishedAt: this.now(),
            ...(interrupted
              ? {
                  output: { ...step.output, outcome: "unknown" },
                  error: "Cancelled during delivery. Check the original action before retrying.",
                }
              : {}),
          },
          { expected: step, runStatus: "cancelled" },
        );
      }
    }
    return cancelled;
  }

  async recoverInterruptedRun(
    workflow: RoutineWorkflowDefinition,
    runId: string,
  ): Promise<RoutineWorkflowRunRecord | null> {
    const run = await this.repository.getRun(runId);
    if (!run || run.status !== "running") return run;
    const interrupted = (await this.repository.listSteps(runId)).filter(
      (step) => step.status === "running" || step.status === "retrying",
    );
    if (interrupted.length === 0) return run;

    const context = this.getContext(run);
    if (interrupted.some((step) => step.output?.deliveryRequestId === step.id)) {
      context.approvalWaitMs =
        (context.approvalWaitMs ?? 0) + Math.max(0, this.now() - run.updatedAt);
    }
    const interruptedIds = new Set(interrupted.map((step) => step.id));
    context.approvedStepIds = context.approvedStepIds.filter((id) => !interruptedIds.has(id));
    for (const step of interrupted) {
      const node = findWorkflowNode(workflow.nodes, step.nodeId);
      const saved = await this.repository.updateStep(
        step.id,
        {
          status: "waiting_for_approval",
          approvalId: randomUUID(),
          error:
            step.output?.deliveryRequestId === step.id
              ? "Chat delivery was interrupted. Approve once to check using the original request ID."
              : node
                ? `${node.name} was interrupted. Its external outcome is unknown; verify it before approving a retry.`
                : "This step was interrupted. Verify its external outcome before approving a retry.",
          finishedAt: undefined,
        },
        { expected: step },
      );
      if (!saved) return this.requireRun(runId);
    }
    return this.repository.updateRun(
      runId,
      {
        status: "waiting_for_approval",
        context,
        error: "One or more interrupted steps require outcome verification before retrying.",
        finishedAt: undefined,
      },
      "running",
    );
  }

  private findReadyNodes(
    workflow: RoutineWorkflowDefinition,
    stepByNode: Map<string, RoutineWorkflowStepRecord>,
  ): Array<{ node: RoutineWorkflowNode; step: RoutineWorkflowStepRecord; skip: boolean }> {
    const candidates: Array<{
      node: RoutineWorkflowNode;
      step: RoutineWorkflowStepRecord;
      skip: boolean;
    }> = [];
    for (const node of workflow.nodes) {
      if (node.id === workflow.starterNodeId) continue;
      const step = stepByNode.get(node.id);
      if (!step || step.status !== "pending") continue;
      const incoming = workflow.edges.filter((edge) => edge.targetNodeId === node.id);
      if (incoming.length === 0) {
        candidates.push({ node, step, skip: true });
        continue;
      }
      const sourceSteps = incoming.map((edge) => ({
        edge,
        step: stepByNode.get(edge.sourceNodeId),
      }));
      if (
        sourceSteps.some((entry) => !entry.step || !TERMINAL_STEP_STATUSES.has(entry.step.status))
      )
        continue;
      const active = sourceSteps.some(({ edge, step: sourceStep }) => {
        if (!sourceStep || sourceStep.status !== "completed") return false;
        const port = String(sourceStep.output?.__port || "success");
        return edge.sourcePort === "always" || String(edge.sourcePort || "success") === port;
      });
      candidates.push({ node, step, skip: !active });
    }
    return candidates;
  }

  private async executeNode(
    routine: Routine,
    workflow: RoutineWorkflowDefinition,
    runId: string,
    node: RoutineWorkflowNode,
    step: RoutineWorkflowStepRecord,
    budget: ExecutionBudget,
  ): Promise<"completed" | "failed" | "waiting_for_approval" | "changed"> {
    const run = await this.requireRun(runId);
    const context = this.getContext(run);
    const variableContext: WorkflowVariableContext = {
      trigger: context.trigger,
      nodes: context.nodes,
      run: { id: run.id, routineId: run.routineId },
    };
    const resolvedInput = resolveWorkflowInputs(node.config, variableContext);
    const approved = context.approvedStepIds.includes(step.id);
    const requiresApproval = this.nodeNeedsApproval(routine, node);
    if (!context.dryRun && requiresApproval && !hasCompleteActionReviewPreview(resolvedInput)) {
      await this.failUnreviewableAction({ run, step, input: resolvedInput });
      return "failed";
    }
    if (!context.dryRun && !approved && requiresApproval) {
      const reviewDigest = workflowActionReviewDigest(
        run.id,
        run.routineId,
        run.workflowVersionId,
        node.id,
        node.operation,
        resolvedInput,
      );
      await this.savePendingActionReview({ run, step, input: resolvedInput, reviewDigest });
      return "waiting_for_approval";
    }
    if (!context.dryRun && approved && requiresApproval) {
      const currentReviewDigest = workflowActionReviewDigest(
        run.id,
        run.routineId,
        run.workflowVersionId,
        node.id,
        node.operation,
        resolvedInput,
      );
      if (!step.reviewDigest || step.reviewDigest !== currentReviewDigest) {
        context.approvedStepIds = context.approvedStepIds.filter((id) => id !== step.id);
        if (!hasCompleteActionReviewPreview(resolvedInput)) {
          await this.failUnreviewableAction({ run, step, input: resolvedInput, context });
          return "failed";
        }
        await this.savePendingActionReview({
          run,
          step,
          input: resolvedInput,
          reviewDigest: currentReviewDigest,
          message:
            "Action details changed after approval. Inspect the updated details and approve again.",
        });
        return "waiting_for_approval";
      }
    }

    const nodeRisk = highestNodeRisk(node);
    const retry = {
      maxAttempts:
        nodeRisk !== "read"
          ? step.attemptCount + 1
          : Math.max(1, Math.min(10, node.retry?.maxAttempts ?? 1)),
      initialDelayMs: Math.max(0, node.retry?.initialDelayMs ?? 500),
      backoffMultiplier: Math.max(1, node.retry?.backoffMultiplier ?? 2),
      maxDelayMs: Math.max(0, node.retry?.maxDelayMs ?? 10_000),
    };
    const deliveryRequestId = node.operation === "chat.notify" ? step.id : undefined;
    let lastError: unknown;
    let claim = step;
    for (let attempt = step.attemptCount + 1; attempt <= retry.maxAttempts; attempt += 1) {
      let acquired: RoutineWorkflowStepRecord | null;
      try {
        acquired = await this.repository.updateStep(
          step.id,
          {
            status: attempt === 1 ? "running" : "retrying",
            attemptCount: attempt,
            input: redactForStorage(resolvedInput),
            ...(deliveryRequestId ? { output: { deliveryRequestId } } : {}),
            error: undefined,
            startedAt: step.startedAt || this.now(),
          },
          { expected: claim },
        );
      } catch {
        const error = "Workflow action could not be recorded and was not sent.";
        const finishedAt = this.now();
        await this.repository.updateStep(
          step.id,
          {
            status: "failed",
            error,
            finishedAt,
          },
          { expected: claim, runPatch: { status: "failed", error, finishedAt } },
        );
        return "changed";
      }
      if (!acquired) return "changed";
      claim = acquired;
      const controller = new AbortController();
      this.trackController(runId, controller);
      let actionReturned = false;
      try {
        const output = await withTimeout(
          this.executeOperation(
            routine,
            workflow,
            runId,
            step.id,
            node,
            resolvedInput,
            variableContext,
            context.dryRun,
            budget,
            controller.signal,
            context.accessProfileId,
            deliveryRequestId,
            [],
            async () => {
              const current = await this.repository.getStep(step.id);
              if (
                current?.status !== acquired.status ||
                current?.attemptCount !== acquired.attemptCount ||
                (await this.repository.getRun(runId))?.status !== "running"
              ) {
                throw new Error("Workflow action is no longer active.");
              }
            },
          ),
          Math.max(1_000, node.timeoutMs ?? 120_000),
          `${node.name} timed out.`,
          () => controller.abort(new Error(`${node.name} timed out.`)),
        );
        actionReturned = true;
        throwIfAborted(controller.signal);
        const normalizedOutput = { ...output, __port: output.__port || "success" };
        context.nodes[node.id] = redactForStorage(normalizedOutput);
        context.executedOperationCount = budget.context.executedOperationCount;
        const completed = await this.repository.updateStep(
          step.id,
          {
            status: "completed",
            output: redactForStorage(normalizedOutput),
            error: undefined,
            finishedAt: this.now(),
          },
          { expected: claim, runPatch: { context } },
        );
        return completed ? "completed" : "changed";
      } catch (error) {
        const uncertain =
          nodeRisk !== "read" &&
          !context.dryRun &&
          (actionReturned ||
            controller.signal.aborted ||
            normalizeToolOutcome(undefined, error, { effect: "unknown" }).status === "unknown" ||
            (error instanceof Error &&
              /fetch failed|HTTP 5\d\d|API error 5\d\d/i.test(error.message)));
        lastError =
          uncertain && !(error instanceof WorkflowActionUnconfirmedError)
            ? new WorkflowActionUnconfirmedError(
                "Action outcome unknown. Check the original action before retrying.",
              )
            : error;
        delete context.nodes[node.id];
        context.executedOperationCount = budget.context.executedOperationCount;
        if (controller.signal.aborted || lastError instanceof WorkflowActionUnconfirmedError) break;
        if (attempt < retry.maxAttempts) {
          const delay = Math.min(
            retry.maxDelayMs,
            retry.initialDelayMs * retry.backoffMultiplier ** (attempt - 1),
          );
          if (delay > 0) await this.sleep(delay);
        }
      } finally {
        this.untrackController(runId, controller);
      }
    }
    if ((await this.repository.getRun(runId))?.status === "cancelled") return "failed";
    if (
      lastError instanceof WorkflowChatDeliveryUnconfirmedError &&
      deliveryRequestId &&
      approved &&
      step.reviewDigest &&
      step.attemptCount < 1
    ) {
      context.approvedStepIds = context.approvedStepIds.filter((id) => id !== step.id);
      await this.savePendingActionReview({
        run,
        step: claim,
        context,
        input: resolvedInput,
        reviewDigest: step.reviewDigest,
        message:
          "Google Chat did not return a delivery receipt. Approve once to check delivery using the original request ID.",
      });
      return "waiting_for_approval";
    }
    const message = lastError instanceof Error ? lastError.message : String(lastError);
    const unknown = lastError instanceof WorkflowActionUnconfirmedError;
    const finishedAt = this.now();
    const failed = await this.repository.updateStep(
      step.id,
      {
        status: "failed",
        error: message,
        output: { __port: "error", ...(unknown ? { outcome: "unknown" } : {}) },
        finishedAt,
      },
      {
        expected: claim,
        runPatch: {
          context,
          ...(unknown ? { status: "failed" as const, error: message, finishedAt } : {}),
        },
      },
    );
    // Unknown writes halt the run atomically, even when onError allows ordinary failures.
    return failed && !unknown ? "failed" : "changed";
  }

  private async executeOperation(
    routine: Routine,
    workflow: RoutineWorkflowDefinition,
    runId: string,
    stepId: string,
    node: RoutineWorkflowNode,
    input: Record<string, unknown>,
    variableContext: WorkflowVariableContext,
    dryRun: boolean,
    budget: ExecutionBudget,
    signal: AbortSignal,
    accessProfileId?: AccessProfileId,
    deliveryRequestId?: string,
    iterationPath: number[] = [],
    assertActive?: () => Promise<void>,
  ): Promise<Record<string, unknown>> {
    throwIfAborted(signal);
    if (this.now() > budget.deadline) {
      throw new Error("Workflow exceeded its configured run-duration limit.");
    }
    if (budget.remaining <= 0) {
      throw new Error("Workflow exceeded its configured operation-count limit.");
    }
    budget.remaining -= 1;
    budget.context.executedOperationCount += 1;
    if (node.operation === "control.condition") {
      const value = evaluateWorkflowComparison(
        input.left,
        String(input.operator || "equals"),
        input.right,
        budget.matchTime,
      );
      return { result: value, __port: value ? "true" : "false" };
    }
    if (node.operation === "control.filter") {
      const items = Array.isArray(input.items) ? input.items : [];
      const path = String(input.path || "");
      const lefts = items.map((item) =>
        path ? lookupWorkflowPath(`item.${path}`, { ...variableContext, item }) : item,
      );
      const keep = evaluateWorkflowComparisonEach(
        lefts,
        String(input.operator || "equals"),
        input.value,
        budget.matchTime,
      );
      const filtered = items.filter((_item, index) => keep[index]);
      return { items: filtered, count: filtered.length };
    }
    if (node.operation === "control.foreach") {
      const items = Array.isArray(input.items) ? input.items : [];
      const limit = Math.min(
        Number(
          input.maxItems ||
            workflow.settings?.maxForEachItems ||
            DEFAULT_WORKFLOW_LIMITS.maxForEachItems,
        ),
        workflow.settings?.maxForEachItems || DEFAULT_WORKFLOW_LIMITS.maxForEachItems,
      );
      if (items.length > limit)
        throw new Error(`Repeat for each received ${items.length} items; the limit is ${limit}.`);
      const results: unknown[] = [];
      for (const [index, item] of items.entries()) {
        let childResult: Record<string, unknown> = { item, index };
        for (const child of node.children || []) {
          const childInput = resolveWorkflowInputs(child.config, {
            ...variableContext,
            item,
            index,
          });
          childResult = await this.executeOperation(
            routine,
            workflow,
            runId,
            stepId,
            child,
            childInput,
            { ...variableContext, item, index },
            dryRun,
            budget,
            signal,
            accessProfileId,
            undefined,
            [...iterationPath, index],
            assertActive,
          );
        }
        results.push(childResult);
      }
      return { items, results, count: results.length };
    }

    if (!this.options.executeAction) {
      if (dryRun)
        return { preview: true, operation: node.operation, input: redactForStorage(input) };
      throw new Error(`No executor is registered for ${node.operation}.`);
    }
    const output = await this.options.executeAction({
      routine,
      workflow,
      node,
      input,
      runId,
      stepId,
      deliveryRequestId,
      iterationPath,
      assertActive,
      dryRun,
      signal,
      accessProfileId,
      textFrom: this.textSubstitutedInto(workflow, node, variableContext),
    });
    if (!dryRun) {
      const verdict = normalizeToolOutcome(output, undefined, {
        effect: getWorkflowOperation(node.operation)?.risk === "read" ? "read" : "unknown",
      });
      if (verdict.status === "unknown" || verdict.status === "cancelled") {
        throw new WorkflowActionUnconfirmedError(
          "No final receipt for this workflow action. Check the original action before retrying.",
        );
      }
      if (!verdict.success) throw new Error("The workflow action reported a failure.");
    }
    return output;
  }

  /**
   * Where the text a node's input substitutes came from. Only what the node's config refers
   * to counts: an earlier step by id, or the trigger. A step inside "repeat for each" that
   * reads the current item is treated as reading everything before it, since the item was
   * taken from an earlier step's output.
   */
  private textSubstitutedInto(
    workflow: RoutineWorkflowDefinition,
    node: RoutineWorkflowNode,
    variableContext: WorkflowVariableContext,
  ): RoutineStepTextSources {
    const roots = workflowInputRoots(node.config);
    const outputs = variableContext.nodes ?? {};
    const everything = roots.has("item");
    const textFrom: RoutineStepTextSources = { taskIds: [], stepKinds: [] };
    for (const [nodeId, output] of Object.entries(outputs)) {
      if (!everything && !roots.has(nodeId)) continue;
      const taskId = output?.taskId;
      if (typeof taskId === "string" && taskId.length > 0) textFrom.taskIds.push(taskId);
      else textFrom.stepKinds.push(findWorkflowNode(workflow.nodes, nodeId)?.operation ?? "");
    }
    if (everything || roots.has("trigger")) {
      textFrom.triggerKind =
        findWorkflowNode(workflow.nodes, workflow.starterNodeId)?.operation ?? "";
    }
    return textFrom;
  }

  private nodeNeedsApproval(routine: Routine, node: RoutineWorkflowNode): boolean {
    if (node.approvalMode === "always_confirm") return true;
    const risk = highestNodeRisk(node);
    if (risk === "data_export") return true;
    if (node.approvalMode === "never_confirm_safe" && (risk === "read" || risk === "local_write"))
      return false;
    switch (routine.approvalPolicy.mode) {
      case "auto_safe":
        return risk === "external_write";
      case "strict_confirm":
        return risk !== "read";
      case "confirm_external":
      case "inherit":
        return risk === "external_write";
    }
  }

  private async savePendingActionReview(input: {
    run: RoutineWorkflowRunRecord;
    step: RoutineWorkflowStepRecord;
    input: Record<string, unknown>;
    reviewDigest: string;
    message?: string;
    context?: StoredRunContext;
  }): Promise<void> {
    await this.repository.updateStep(
      input.step.id,
      {
        status: "waiting_for_approval",
        input: redactForStorage(input.input),
        reviewDigest: input.reviewDigest,
        approvalId: randomUUID(),
        error: input.message,
        finishedAt: undefined,
      },
      {
        expected: input.step,
        runStatus: input.run.status,
        runPatch: {
          status: "waiting_for_approval",
          error: input.message,
          finishedAt: undefined,
          ...(input.context ? { context: input.context } : {}),
        },
      },
    );
  }

  private async failUnreviewableAction(input: {
    run: RoutineWorkflowRunRecord;
    step: RoutineWorkflowStepRecord;
    input: Record<string, unknown>;
    context?: StoredRunContext;
  }): Promise<void> {
    const message =
      "Action details exceed the review limit and cannot be approved safely. Split the target list or simplify the action.";
    await this.repository.updateStep(
      input.step.id,
      {
        status: "failed",
        input: redactForStorage(input.input),
        error: message,
        approvalId: undefined,
        reviewDigest: undefined,
        finishedAt: this.now(),
      },
      {
        expected: input.step,
        runStatus: input.run.status,
        runPatch: {
          status: "failed",
          ...(input.context ? { context: input.context } : {}),
          error: message,
          finishedAt: this.now(),
        },
      },
    );
  }

  private async finishRun(
    runId: string,
    stepByNode: Map<string, RoutineWorkflowStepRecord>,
  ): Promise<RoutineWorkflowRunRecord> {
    const context = this.getContext(await this.requireRun(runId));
    const failed = Array.from(stepByNode.values()).filter((step) => step.status === "failed");
    return (await this.repository.updateRun(
      runId,
      {
        status: failed.length > 0 ? "partial_success" : "completed",
        output: context.nodes,
        error:
          failed.length > 0
            ? failed
                .map((step) => step.error)
                .filter(Boolean)
                .join("; ")
            : undefined,
        finishedAt: this.now(),
      },
      "running",
    ))!;
  }

  private async requireRun(runId: string): Promise<RoutineWorkflowRunRecord> {
    const run = await this.repository.getRun(runId);
    if (!run) throw new Error(`Workflow run not found: ${runId}`);
    return run;
  }

  private getContext(run: RoutineWorkflowRunRecord): StoredRunContext {
    const raw = run.context || {};
    return {
      trigger: isRecord(raw.trigger) ? raw.trigger : {},
      nodes: isRecord(raw.nodes) ? (raw.nodes as Record<string, Record<string, unknown>>) : {},
      approvedStepIds: Array.isArray(raw.approvedStepIds)
        ? raw.approvedStepIds.filter((value): value is string => typeof value === "string")
        : [],
      dryRun: Boolean(raw.dryRun),
      approvalWaitMs: typeof raw.approvalWaitMs === "number" ? Math.max(0, raw.approvalWaitMs) : 0,
      executedOperationCount: Number.isFinite(Number(raw.executedOperationCount))
        ? Math.max(0, Number(raw.executedOperationCount))
        : 0,
      ...(typeof raw.accessProfileId === "string" && raw.accessProfileId.trim()
        ? { accessProfileId: raw.accessProfileId.trim() as AccessProfileId }
        : {}),
    };
  }

  private trackController(runId: string, controller: AbortController): void {
    const controllers = this.activeControllers.get(runId) || new Set<AbortController>();
    controllers.add(controller);
    this.activeControllers.set(runId, controllers);
  }

  private untrackController(runId: string, controller: AbortController): void {
    const controllers = this.activeControllers.get(runId);
    if (!controllers) return;
    controllers.delete(controller);
    if (controllers.size === 0) this.activeControllers.delete(runId);
  }
}

function highestNodeRisk(node: RoutineWorkflowNode): WorkflowRiskLevel {
  const order: WorkflowRiskLevel[] = ["read", "local_write", "external_write", "data_export"];
  const risks = [getWorkflowOperation(node.operation)?.risk || "external_write"];
  for (const child of node.children || []) risks.push(highestNodeRisk(child));
  return risks.reduce(
    (highest, risk) => (order.indexOf(risk) > order.indexOf(highest) ? risk : highest),
    "read",
  );
}

function workflowActionReviewDigest(
  runId: string,
  routineId: string,
  workflowVersionId: string,
  nodeId: string,
  operation: string,
  input: Record<string, unknown>,
): string {
  const canonicalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (!isRecord(value)) return value;
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)]),
    );
  };
  return createHash("sha256")
    .update(
      JSON.stringify(
        canonicalize({ runId, routineId, workflowVersionId, nodeId, operation, input }),
      ),
    )
    .digest("hex");
}

function hasCompleteActionReviewPreview(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(value)) {
    return (
      value.length <= 200 && value.every((item) => hasCompleteActionReviewPreview(item, depth + 1))
    );
  }
  if (!isRecord(value)) return true;
  return Object.values(value).every((item) => hasCompleteActionReviewPreview(item, depth + 1));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function redactForStorage(value: Record<string, unknown>): Record<string, unknown> {
  const sensitive = /token|secret|password|authorization|api[_-]?key/i;
  const visit = (input: unknown, depth = 0): unknown => {
    if (depth > 8) return "[truncated]";
    if (Array.isArray(input)) return input.slice(0, 200).map((item) => visit(item, depth + 1));
    if (!isRecord(input)) return input;
    return Object.fromEntries(
      Object.entries(input).map(([key, child]) => [
        key,
        sensitive.test(key) ? "[redacted]" : visit(child, depth + 1),
      ]),
    );
  };
  return visit(value) as Record<string, unknown>;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
  onTimeout?: () => void,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          onTimeout?.();
          reject(new Error(message));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return;
  throw signal.reason instanceof Error
    ? signal.reason
    : new Error("Workflow action was cancelled.");
}

function findWorkflowNode(
  nodes: RoutineWorkflowNode[],
  nodeId: string,
): RoutineWorkflowNode | undefined {
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    const child = findWorkflowNode(node.children || [], nodeId);
    if (child) return child;
  }
  return undefined;
}
