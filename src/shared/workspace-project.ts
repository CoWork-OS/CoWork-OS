/**
 * Workspace projects: one project per opted-in local workspace. A project keeps a goal, a
 * versioned plan of a few tasks with their expected outputs, dependencies and checks, and the
 * runs started from those plans. A run is an orchestration graph whose nodes start as ordinary
 * top-level tasks in the workspace, so each task resumes after an app restart on its own.
 *
 * Shared by the main process (validation, prompts) and the renderer (types, overview).
 */
import { isApprovalDecisionQuestionId } from "./approval-draft-presentation";
import { classifyTaskActivity } from "./attention";
import {
  hasProjectEvidence,
  projectDeliveryDescription,
  requireProjectDelivery,
  type ProjectDelivery,
  type ProjectEvidence,
} from "./project-delivery";
import type {
  ApprovalRequest,
  InputRequest,
  OrchestrationGraphNode,
  OrchestrationGraphRun,
  Task,
} from "./types";

export const PROJECT_MAX_TASKS = 5;
/** Tasks of one run that may work at the same time. */
export const PROJECT_MAX_PARALLEL = 2;
export const PROJECT_NAME_MAX = 120;
export const PROJECT_GOAL_MAX = 4_000;
export const PROJECT_CONSTRAINTS_MAX = 4_000;
export const PROJECT_TASK_TITLE_MAX = 120;
export const PROJECT_TASK_TEXT_MAX = 4_000;
export const PROJECT_TASK_KEY_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** The latest time a date can hold, in milliseconds; a due date must be a real date. */
export const PROJECT_MAX_DUE_AT = 8_640_000_000_000_000;

export function isValidProjectDueAt(value: unknown): value is number {
  return (
    typeof value === "number" && Number.isInteger(value) && value > 0 && value <= PROJECT_MAX_DUE_AT
  );
}

export interface WorkspaceProject {
  id: string;
  workspaceId: string;
  name: string;
  goal: string;
  dueAt?: number;
  status: "active" | "archived";
  createdAt: number;
  updatedAt: number;
}

export interface WorkspaceProjectPlanTask {
  /** Stable within the plan: lowercase letters, digits and dashes. */
  key: string;
  title: string;
  /** What the task should do. */
  instructions: string;
  /** What the task should deliver, such as a file. */
  output: string;
  /** Absent on plans saved before versioned checks. They must be reviewed before use. */
  delivery?: ProjectDelivery;
  /** Human review guidance, never interpreted as an automatic pass. */
  check: string;
  /** Keys of the tasks whose results this task needs first. */
  dependsOn: string[];
}

/** One saved revision of a project's brief and plan. Revisions are never changed. */
export interface WorkspaceProjectPlan {
  id: string;
  projectId: string;
  revision: number;
  /** The project's name and goal when this revision was saved. */
  name: string;
  goal: string;
  constraints?: string;
  dueAt?: number;
  tasks: WorkspaceProjectPlanTask[];
  createdAt: number;
}

/** A plan revision that was started. Its id is the orchestration run's id. */
export interface WorkspaceProjectRun {
  id: string;
  projectId: string;
  planId: string;
  planRevision: number;
  /** The run's record in the workspace's task list. It never runs itself. */
  rootTaskId: string;
  createdAt: number;
}

export interface WorkspaceProjectEnableRequest {
  workspaceId: string;
  name: string;
  goal: string;
  dueAt?: number | null;
}

export interface WorkspaceProjectSavePlanRequest {
  projectId: string;
  /** The revision the edit started from; 0 for the first plan. */
  baseRevision: number;
  goal?: string;
  constraints?: string;
  tasks: WorkspaceProjectPlanTask[];
}

export interface WorkspaceProjectStartRequest {
  projectId: string;
  planId: string;
  /** One id per Start action. Repeating it returns the run it already started. */
  requestId: string;
}

export interface WorkspaceProjectStartResult {
  run: WorkspaceProjectRun;
  /** False when this request had already started the run. */
  created: boolean;
}

/** A file a finished task left in the workspace, with its content hash at that moment. */
export interface WorkspaceProjectDeliverable {
  /** Legacy file lists lack an artifact id. They remain historical records only. */
  runId?: string;
  artifactId?: string;
  taskKey: string;
  taskId?: string;
  /** Workspace-relative, with forward slashes. */
  path: string;
  sha256: string;
  /**
   * Earlier files stay visible when reviewed or when no newer run listed that path.
   * The task's name comes from the earlier plan.
   */
  earlierRun?: { taskTitle: string };
}

export type WorkspaceProjectTaskState =
  | "waiting" // its prerequisites have not finished
  | "queued"
  | "working"
  | "needs_you"
  | "done"
  | "failed"
  | "blocked" // a prerequisite failed, or its outcome is unknown after a restart
  | "cancelled";

export interface WorkspaceProjectTaskView {
  key: string;
  title: string;
  output: string;
  check: string;
  dependsOn: string[];
  delivery?: ProjectDelivery;
  /** Only verified text and receipt references are projected here. */
  text?: string;
  receiptId?: string;
  state: WorkspaceProjectTaskState;
  /** Short reason in text, such as "Approval needed". */
  label: string;
  taskId?: string;
  error?: string;
}

export interface WorkspaceProjectDecision {
  /**
   * How to answer it: an approval with respondToApproval, an input request (including a
   * desktop approval card) with respondToInputRequest.
   */
  kind: "approval" | "input_request";
  /**
   * The approval or input request id. A card still open when the app quits is withdrawn; its
   * task then comes back waiting for a reply instead.
   */
  id: string;
  taskId: string;
  taskKey: string;
  summary: string;
  requestedAt: number;
}

export type WorkspaceProjectPhase =
  | "planning" // no run started yet
  | "needs_you"
  | "working"
  | "blocked"
  | "ready_for_review"
  | "stopped";

export interface WorkspaceProjectOverview {
  project: WorkspaceProject;
  plan?: WorkspaceProjectPlan;
  /** The latest run, which may have started from an older plan revision. */
  run?: WorkspaceProjectRun;
  /** The plan revision the latest run started from. */
  runPlan?: WorkspaceProjectPlan;
  phase: WorkspaceProjectPhase;
  /** Whether the latest run is still going, separate from the headline phase. */
  runStatus?: OrchestrationGraphRun["status"];
  counts: Record<"working" | "needsYou" | "queued" | "done" | "failed" | "blocked", number>;
  tasks: WorkspaceProjectTaskView[];
  decisions: WorkspaceProjectDecision[];
  deliverables: WorkspaceProjectDeliverable[];
}

/** What the store reads for one overview; `deriveWorkspaceProjectOverview` shapes it. */
export interface WorkspaceProjectOverviewRecords {
  project: WorkspaceProject;
  plan?: WorkspaceProjectPlan;
  run?: WorkspaceProjectRun;
  runPlan?: WorkspaceProjectPlan;
  graphRun?: Pick<OrchestrationGraphRun, "id" | "status">;
  nodes: Array<
    Pick<
      OrchestrationGraphNode,
      "id" | "key" | "status" | "taskId" | "error" | "metadata" | "output"
    >
  >;
  tasks: Task[];
  approvals: ApprovalRequest[];
  inputRequests: InputRequest[];
  /** Nodes of the project's earlier runs, newest run first, read for the files they made. */
  earlierNodes?: Array<
    Pick<OrchestrationGraphNode, "key" | "title" | "taskId" | "metadata"> & {
      runId?: string;
      reviewed?: boolean;
    }
  >;
}

/** The task that lists a project run in the workspace. The graph runs its work; it never runs. */
export function isWorkspaceProjectRunRecord(task: Pick<Task, "agentConfig"> | undefined): boolean {
  return Boolean(task?.agentConfig?.workspaceProjectRun);
}

const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function requireText(value: unknown, label: string, max: number): string {
  const text = clean(value);
  if (!text) throw new Error(`${label} is required.`);
  if (text.length > max) throw new Error(`${label} is longer than ${max} characters.`);
  return text;
}

/**
 * Check a plan's tasks and return them trimmed. Throws a message a person can act on when a key
 * repeats, a dependency names an unknown task or itself, or the dependencies form a loop.
 */
export function normalizeProjectPlanTasks(tasks: unknown): WorkspaceProjectPlanTask[] {
  if (!Array.isArray(tasks) || tasks.length === 0) throw new Error("Add at least one task.");
  if (tasks.length > PROJECT_MAX_TASKS) {
    throw new Error(`A project plan can have at most ${PROJECT_MAX_TASKS} tasks.`);
  }
  const normalized = tasks.map((raw, index): WorkspaceProjectPlanTask => {
    const task = (raw ?? {}) as Partial<WorkspaceProjectPlanTask>;
    const key = clean(task.key);
    if (!PROJECT_TASK_KEY_PATTERN.test(key)) {
      throw new Error(
        `Task ${index + 1} needs a key of lowercase letters, digits and dashes (at most 40).`,
      );
    }
    const dependsOn = Array.isArray(task.dependsOn) ? task.dependsOn.map(clean) : [];
    return {
      key,
      title: requireText(task.title, `Task ${index + 1} title`, PROJECT_TASK_TITLE_MAX),
      instructions: requireText(
        task.instructions,
        `Task ${index + 1} instructions`,
        PROJECT_TASK_TEXT_MAX,
      ),
      output: requireText(task.output, `Task ${index + 1} output`, PROJECT_TASK_TEXT_MAX),
      check: requireText(task.check, `Task ${index + 1} check`, PROJECT_TASK_TEXT_MAX),
      delivery: requireProjectDelivery(task.delivery, `Task ${index + 1}`),
      dependsOn: [...new Set(dependsOn)],
    };
  });
  const files = new Set<string>();
  const keys = new Set<string>();
  for (const task of normalized) {
    if (keys.has(task.key)) throw new Error(`Two tasks use the key "${task.key}".`);
    keys.add(task.key);
    if (task.delivery?.kind === "file") {
      const file = task.delivery.path;
      // Plans travel between case-sensitive and case-insensitive workspaces.
      const key = file.normalize("NFC").toLowerCase();
      if (files.has(key))
        throw new Error(`Choose a different output path for each task. Two tasks use "${file}".`);
      files.add(key);
    }
  }
  for (const task of normalized) {
    for (const dependency of task.dependsOn) {
      if (dependency === task.key) throw new Error(`"${task.title}" cannot depend on itself.`);
      if (!keys.has(dependency)) {
        throw new Error(`"${task.title}" depends on an unknown task "${dependency}".`);
      }
    }
  }
  const byKey = new Map(normalized.map((task) => [task.key, task]));
  const state = new Map<string, "visiting" | "done">();
  const visit = (key: string): void => {
    if (state.get(key) === "done") return;
    if (state.get(key) === "visiting") {
      throw new Error("The task dependencies form a loop. Remove one dependency.");
    }
    state.set(key, "visiting");
    for (const dependency of byKey.get(key)?.dependsOn ?? []) visit(dependency);
    state.set(key, "done");
  };
  for (const task of normalized) visit(task.key);
  return normalized;
}

export function normalizeProjectBrief(input: {
  name?: unknown;
  goal?: unknown;
  constraints?: unknown;
}): { name: string; goal: string; constraints?: string } {
  const constraints = clean(input.constraints);
  if (constraints.length > PROJECT_CONSTRAINTS_MAX) {
    throw new Error(`Constraints are longer than ${PROJECT_CONSTRAINTS_MAX} characters.`);
  }
  return {
    name: requireText(input.name, "Project name", PROJECT_NAME_MAX),
    goal: requireText(input.goal, "Project goal", PROJECT_GOAL_MAX),
    ...(constraints ? { constraints } : {}),
  };
}

const PROJECT_TASK_CONTEXT = '\n\nADDITIONAL CONTEXT:\nYou are doing one task of the project "';

/** Route the worker on its own request. Keep project context in the model's full prompt. */
export function projectTaskRoutingPrompt(prompt: string): string {
  const end = prompt.indexOf(PROJECT_TASK_CONTEXT);
  return end > 0 ? prompt.slice(0, end) : prompt;
}

/** The prompt one planned task starts with. Results of its prerequisites are added at dispatch. */
export function buildProjectTaskPrompt(
  plan: Pick<WorkspaceProjectPlan, "name" | "goal" | "constraints" | "dueAt">,
  task: WorkspaceProjectPlanTask,
): string {
  const lines = [
    `Your task: ${task.title}`,
    task.instructions,
    "",
    "Deliver:",
    task.output,
    "",
    // The Done when field belongs to the reviewer. Passing it to the executor can
    // turn a simple text answer into a demand to inspect a file or run a command.
    ...(task.delivery ? [`Required output: ${projectDeliveryDescription(task.delivery)}`, ""] : []),
    ...(plan.constraints ? ["Constraints that apply to every task:", plan.constraints, ""] : []),
    task.delivery?.kind === "external_receipt"
      ? "Do only the specified work. A receipt requirement grants no permission. Respect all approval and access rules. If the operation is unavailable or unapproved, stop and explain."
      : "Do only this task. Do not publish, send or post anything outside the workspace.",
    task.delivery?.kind === "text"
      ? "Put the requested text in your final answer."
      : task.delivery?.kind === "file"
        ? "Use a workspace file-writing or document tool that records the output. End with a short summary naming the file."
        : "End with a short summary that names each file you created or changed.",
  ];
  // The executor excludes this section when deriving the worker's own output
  // obligations. A project goal can name a different step's final document.
  const context = [`${PROJECT_TASK_CONTEXT}${plan.name}".`, "", "Project goal:", plan.goal];
  if (isValidProjectDueAt(plan.dueAt)) {
    context.push("", `Planning context: the project is due ${new Date(plan.dueAt).toISOString()}.`);
  }
  return lines.join("\n") + context.join("\n");
}

function deliverablesOf(
  node: Pick<OrchestrationGraphNode, "key" | "taskId" | "metadata">,
  runId?: string,
): WorkspaceProjectDeliverable[] {
  const evidence = node.metadata?.projectEvidence as ProjectEvidence | undefined;
  if (
    evidence?.version === 1 &&
    evidence.kind === "file" &&
    evidence.runId === runId &&
    evidence.taskId === node.taskId &&
    evidence.taskKey === node.key
  ) {
    return [
      {
        runId,
        taskKey: node.key,
        taskId: node.taskId,
        artifactId: evidence.artifactId,
        path: evidence.path,
        sha256: evidence.sha256,
      },
    ];
  }
  const raw = node.metadata?.deliverables;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const path = clean((entry as { path?: unknown })?.path);
    const sha256 = clean((entry as { sha256?: unknown })?.sha256);
    return path && sha256 ? [{ taskKey: node.key, taskId: node.taskId, path, sha256 }] : [];
  });
}

/**
 * The latest run's files plus earlier paths and accepted revisions. A new task
 * writing to the same path must not hide the review of an earlier run.
 */
function projectDeliverables(
  records: WorkspaceProjectOverviewRecords,
): WorkspaceProjectDeliverable[] {
  const latest = records.nodes.flatMap((node) => deliverablesOf(node, records.run?.id));
  const listed = new Set(latest.map((file) => file.path));
  const earlier = (records.earlierNodes ?? []).flatMap((node) =>
    deliverablesOf(node, node.runId).flatMap((file) => {
      if (listed.has(file.path) && !node.reviewed) return [];
      listed.add(file.path);
      return [{ ...file, earlierRun: { taskTitle: clean(node.title) || node.key } }];
    }),
  );
  return [...latest, ...earlier];
}

function taskView(
  planTask: WorkspaceProjectPlanTask,
  node: WorkspaceProjectOverviewRecords["nodes"][number] | undefined,
  task: Task | undefined,
  pendingDecisions: number,
  runId?: string,
): WorkspaceProjectTaskView {
  const base = {
    key: planTask.key,
    title: planTask.title,
    output: planTask.output,
    check: planTask.check,
    ...(planTask.delivery ? { delivery: planTask.delivery } : {}),
    dependsOn: planTask.dependsOn,
    ...(node?.taskId ? { taskId: node.taskId } : {}),
  };
  const error = node?.error || (typeof task?.error === "string" ? task.error : undefined);
  const view = (state: WorkspaceProjectTaskState, label: string): WorkspaceProjectTaskView => ({
    ...base,
    state,
    label,
    ...(error && (state === "failed" || state === "blocked") ? { error } : {}),
  });
  if (!node) return view("waiting", "Not started");
  switch (node.status) {
    case "completed": {
      if (
        !runId ||
        !planTask.delivery ||
        !hasProjectEvidence(node, runId, task, planTask.delivery)
      ) {
        return view("blocked", "Output needs review");
      }
      const evidence = node.metadata?.projectEvidence as ProjectEvidence;
      return {
        ...view("done", "Done"),
        ...(evidence.kind === "text" ? { text: task?.resultSummary } : {}),
        ...(evidence.kind === "external_receipt" ? { receiptId: evidence.receiptId } : {}),
      };
    }
    case "failed":
      return view("failed", "Failed");
    case "cancelled":
      return view("cancelled", "Stopped");
    case "blocked":
      if (node.metadata?.deliveryError) return view("blocked", "Output check failed");
      // Blocked either because the app stopped while the task was being started or stopped,
      // so whether it ran is not known, or because a task it needs did not finish.
      return view(
        "blocked",
        node.taskId || node.metadata?.dispatchOutcome === "unknown"
          ? "Outcome unknown"
          : "Waiting on a failed task",
      );
    case "pending":
      return view("waiting", "Waiting on earlier tasks");
    case "ready":
      return view("queued", "Queued");
  }
  if (pendingDecisions > 0) return view("needs_you", "Needs your answer");
  const activity = task ? classifyTaskActivity(task) : null;
  if (activity?.category === "needs-you") return view("needs_you", activity.label);
  if (activity?.category === "running") return view("working", activity.label);
  return view("queued", activity?.label || "Starting");
}

/** Shape the stored records into what the project screen shows. Pure, so it can be rebuilt. */
export function deriveWorkspaceProjectOverview(
  records: WorkspaceProjectOverviewRecords,
): WorkspaceProjectOverview {
  const plan = records.runPlan ?? records.plan;
  const nodesByKey = new Map(records.nodes.map((node) => [node.key, node]));
  const tasksById = new Map(
    records.tasks
      .filter(
        (task) =>
          task.workspaceId === records.project.workspaceId &&
          (!task.agentConfig?.workspaceProjectTask ||
            task.agentConfig.workspaceProjectTask.projectId === records.project.id),
      )
      .map((task) => [task.id, task]),
  );
  const keyByTaskId = new Map(
    records.nodes.flatMap((node) => {
      const task = node.taskId ? tasksById.get(node.taskId) : undefined;
      if (
        records.graphRun?.status !== "running" ||
        node.status !== "running" ||
        !task ||
        task.outcomeReason === "cancelling" ||
        ["completed", "failed", "cancelled", "interrupted"].includes(task.status)
      )
        return [];
      return [[task.id, node.key] as const];
    }),
  );
  // A desktop approval is asked as a task input card backed by an approval row. The person
  // answers the card, so the row behind it is not listed as a second decision.
  const pendingInputs = records.inputRequests.filter((request) => request.status === "pending");
  const approvalCardTaskIds = new Set(
    pendingInputs
      .filter((request) =>
        request.questions.some((question) => isApprovalDecisionQuestionId(question.id)),
      )
      .map((request) => request.taskId),
  );
  const decisions: WorkspaceProjectDecision[] = [
    ...records.approvals
      .filter(
        (approval) =>
          approval.status === "pending" &&
          !approval.resolvedAt &&
          !approvalCardTaskIds.has(approval.taskId),
      )
      .map((approval) => ({
        kind: "approval" as const,
        id: approval.id,
        taskId: approval.taskId,
        taskKey: keyByTaskId.get(approval.taskId) ?? "",
        summary: approval.description,
        requestedAt: approval.requestedAt,
      })),
    ...pendingInputs.map((request) => ({
      kind: "input_request" as const,
      id: request.id,
      taskId: request.taskId,
      taskKey: keyByTaskId.get(request.taskId) ?? "",
      summary: request.questions[0]?.question ?? "A task asked a question.",
      requestedAt: request.requestedAt,
    })),
  ]
    .filter((decision) => decision.taskKey)
    .sort((a, b) => a.requestedAt - b.requestedAt);
  const decisionsByTask = new Map<string, number>();
  for (const decision of decisions) {
    decisionsByTask.set(decision.taskId, (decisionsByTask.get(decision.taskId) ?? 0) + 1);
  }
  const tasks = records.run
    ? (plan?.tasks ?? []).map((planTask) => {
        const node = nodesByKey.get(planTask.key);
        const task = node?.taskId ? tasksById.get(node.taskId) : undefined;
        return taskView(
          planTask,
          node,
          task,
          node?.taskId ? (decisionsByTask.get(node.taskId) ?? 0) : 0,
          records.run?.id,
        );
      })
    : (plan?.tasks ?? []).map((planTask) => taskView(planTask, undefined, undefined, 0));
  const count = (state: WorkspaceProjectTaskState) =>
    tasks.filter((task) => task.state === state).length;
  const counts = {
    working: count("working"),
    needsYou: count("needs_you"),
    queued: count("queued") + count("waiting"),
    done: count("done"),
    failed: count("failed"),
    blocked: count("blocked"),
  };
  const runStatus = records.graphRun?.status;
  // A run whose graph is gone (its record in the task list was deleted) does nothing more.
  const phase: WorkspaceProjectPhase = !records.run
    ? "planning"
    : !records.graphRun
      ? "stopped"
      : counts.needsYou > 0
        ? "needs_you"
        : counts.working > 0 || (runStatus === "running" && counts.queued > 0)
          ? "working"
          : runStatus === "cancelled" || tasks.some((task) => task.state === "cancelled")
            ? "stopped"
            : counts.failed > 0 || counts.blocked > 0
              ? "blocked"
              : runStatus === "completed" && tasks.length > 0 && counts.done === tasks.length
                ? "ready_for_review"
                : runStatus === "running"
                  ? "working"
                  : "stopped";
  return {
    project: records.project,
    ...(records.plan ? { plan: records.plan } : {}),
    ...(records.run ? { run: records.run } : {}),
    ...(records.runPlan ? { runPlan: records.runPlan } : {}),
    phase,
    ...(runStatus ? { runStatus } : {}),
    counts,
    tasks,
    decisions,
    deliverables: projectDeliverables(records),
  };
}
