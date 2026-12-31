/**
 * Second opinions. Each one is a hidden session of its own, linked to the session it reviews,
 * that runs the model the person picked with read-only tools (docs/second-opinion.md). Nothing
 * here runs by itself: every review, stop and send back is the person's click in the window.
 */
import { randomUUID } from "node:crypto";
import {
  composeSecondOpinionMessage,
  parseSecondOpinion,
  whyNoSecondOpinion,
  type SecondOpinionConfig,
  type SecondOpinionPreview,
  type SecondOpinionSendInput,
  type SecondOpinionStartInput,
  type SecondOpinionStatus,
  type SecondOpinionView,
} from "../../../shared/second-opinion";
import {
  CLAUDE_CODE_RUNTIME_CONFIG,
  withClaudeCodeOptions,
} from "../../../shared/claude-code-runtime";
import type {
  AgentConfig,
  Task,
  TaskEvent,
  Workspace,
  WorktreeCandidate,
} from "../../../shared/types";
import { getReadOnlyExecutionToolRestrictions } from "../runtime/worker-role-registry";
import { effectiveEventType } from "../watchdog/watchdog-progress-judge";
import { collectChanges, diffOfChanges, eventMatches, filesChangedSince } from "./changes";
import { buildSecondOpinionRequest } from "./prompt";
import { preparePatchRequest, previewPatch } from "./patch-review";

/** What the service needs of the daemon. */
export interface SecondOpinionHost {
  getCandidate?(taskId: string): Promise<{ candidate: WorktreeCandidate; paths: string[] }>;
  validateReviewer?(config: AgentConfig): void;
  getTask(taskId: string): Task | undefined;
  getEvents(taskId: string, types?: string[]): TaskEvent[];
  /** The session's folder with its access limits, or its worktree. */
  getWorkspace(taskId: string): Workspace | undefined;
  /** Every review of a session, oldest first. */
  findReviews(taskId: string): Task[];
  createReview(source: Task, params: { title: string; agentConfig: AgentConfig }): Task;
  saveConfig(taskId: string, agentConfig: AgentConfig): void;
  sendRequest(
    taskId: string,
    message: string,
    options: { fromMainWindow: boolean },
  ): Promise<unknown>;
  stop(taskId: string): Promise<void>;
  carryUntrustedSources(fromTaskId: string, toTaskId: string): void;
  /** Whether the session's agent is at work right now, in this run of the app. */
  isWorking(taskId: string): boolean;
  sendToSession(
    taskId: string,
    message: string,
    options: { messageId: string; fromMainWindow: boolean },
  ): Promise<unknown>;
  onStartFailed(taskId: string, error: unknown): void;
}

const ACTIVE = new Set<Task["status"]>(["pending", "queued", "planning", "executing"]);
const TITLE_MAX = 80;
/** All a reviewer gets. Text in the files it reads can't make it reach for anything else. */
const REVIEWER_TOOLS = [
  "read_file",
  "read_files",
  "list_directory",
  "get_file_info",
  "search_files",
  "glob",
  "grep",
  "parse_document",
];

/** After these, a turn without an answer gets none. */
const ENDED_EARLY = new Set<Task["status"]>(["failed", "cancelled", "interrupted"]);

const messageOf = (event: TaskEvent): string => {
  const payload = event.payload as { message?: unknown; content?: unknown } | undefined;
  const text = payload?.message ?? payload?.content;
  return typeof text === "string" ? text.trim() : "";
};
const isInternal = (event: TaskEvent) =>
  (event.payload as { internal?: unknown } | undefined)?.internal === true;

export class SecondOpinionService {
  /** Reviews whose first message is on its way: their session has no agent at work yet. */
  private readonly starting = new Set<string>();
  private readonly sending = new Set<string>();

  constructor(private readonly host: SecondOpinionHost) {}

  /** What would be sent, for the line under the question. */
  async preview(taskId: string, eventId: string): Promise<SecondOpinionPreview> {
    if (eventId.startsWith("worktree:")) {
      const patch = await previewPatch(this.host, taskId, eventId.slice("worktree:".length));
      return { patch, files: patch.changes.map((f) => f.path), leftOut: patch.exclusions.length };
    }
    const { workspace, events, reply } = this.source(taskId, eventId);
    const changes = await collectChanges(events, reply.id, workspace);
    return { files: changes.files.map((file) => file.path), leftOut: changes.leftOut };
  }

  async start(
    input: SecondOpinionStartInput,
    { fromMainWindow }: { fromMainWindow: boolean },
  ): Promise<SecondOpinionView> {
    if (input.patch) {
      const task = this.host.getTask(input.taskId);
      if (!task) throw new Error("This task no longer exists.");
      this.assertNoneRunning(task.id);
      const preview = await previewPatch(this.host, task.id, input.patch.revision);
      const { scope, message } = preparePatchRequest(preview, input);
      const config = reviewerConfig(task.agentConfig, {
        patch: scope,
        files: [],
        reviewer: input.reviewer,
        eventId: input.eventId,
        replyId: input.eventId,
        question: input.question?.trim(),
      });
      this.host.validateReviewer?.(config);
      const latest = await this.host.getCandidate?.(task.id);
      if (latest?.candidate.revision !== scope.revision)
        throw new Error("This revision changed. Review it again.");
      this.assertNoneRunning(task.id);
      const review = this.host.createReview(task, {
        title: `Review ${scope.branch} · ${scope.head.slice(0, 8)}`.slice(0, TITLE_MAX),
        agentConfig: config,
      });
      this.host.carryUntrustedSources(task.id, review.id);
      return this.begin(review, message, fromMainWindow);
    }
    const { task, workspace, events, reply } = this.source(input.taskId, input.eventId);
    this.assertNoneRunning(task.id);
    const changes = await collectChanges(events, reply.id, workspace);
    const diff = await diffOfChanges(workspace.path, changes.files);
    // Two clicks can both get here while the files are read.
    this.assertNoneRunning(task.id);

    const question = input.question?.trim() || undefined;
    const review = this.host.createReview(task, {
      title: `Second opinion: ${task.title}`.slice(0, TITLE_MAX),
      agentConfig: reviewerConfig(task.agentConfig, {
        eventId: input.eventId,
        replyId: reply.id,
        ...(question ? { question } : {}),
        reviewer: input.reviewer,
        files: changes.files.map(({ path, hash }) => ({ path, hash })),
      }),
    });
    // The reviewer reads the reply, which may repeat what the session read elsewhere.
    this.host.carryUntrustedSources(task.id, review.id);

    const asked = events
      .slice(0, events.indexOf(reply))
      .filter((event) => event.type === "user_message" && !isInternal(event) && messageOf(event));
    const first = task.userPrompt || task.rawPrompt || task.prompt;
    const request = asked.length > 0 ? messageOf(asked[asked.length - 1]) : first;
    const message = buildSecondOpinionRequest({
      question,
      request,
      ...(request.trim() !== first.trim() ? { firstRequest: first } : {}),
      reply: messageOf(reply),
      files: changes.files,
      leftOut: changes.leftOut,
      diff,
    });
    return this.begin(review, message, fromMainWindow);
  }

  private begin(review: Task, message: string, fromMainWindow: boolean) {
    this.starting.add(review.id);
    void this.host
      .sendRequest(review.id, message, { fromMainWindow })
      .catch((error) => this.host.onStartFailed(review.id, error))
      .finally(() => this.starting.delete(review.id));
    return this.view(this.host.getTask(review.id) ?? review);
  }

  /** Let Work skip Git and transcript reads on unchecked tasks with no patch reviews. */
  hasPatchReviews(taskId: string): boolean {
    return this.host
      .findReviews(taskId)
      .some((review) => !!review.agentConfig?.secondOpinion?.patch);
  }

  async list(taskId: string, knownRevision?: string): Promise<SecondOpinionView[]> {
    const reviews = this.host.findReviews(taskId);
    // A single host inspection is sufficient even with many historical reviewers.
    const revision =
      knownRevision ??
      (reviews.some((r) => r.agentConfig?.secondOpinion?.patch)
        ? ((await this.host.getCandidate?.(taskId).catch(() => undefined))?.candidate.revision ??
          "unavailable")
        : undefined);
    return Promise.all(reviews.map((review) => this.view(review, revision)));
  }

  /** The session a review belongs to, for the check that the caller may manage it. */
  sessionOf(id: string): string {
    return this.review(id).sessionId;
  }

  async stop(id: string): Promise<void> {
    this.review(id);
    await this.host.stop(id);
  }

  /** Takes the points the person ticked back to the session, as the review wrote them. */
  async send(
    { id, points }: SecondOpinionSendInput,
    { fromMainWindow }: { fromMainWindow: boolean },
  ): Promise<void> {
    if (this.sending.has(id)) throw new Error("These points are already being sent.");
    this.sending.add(id);
    try {
      await this.returnFindings(id, points, fromMainWindow);
    } finally {
      this.sending.delete(id);
    }
  }

  private async returnFindings(id: string, points: number[], fromMainWindow: boolean) {
    const { task, config, sessionId } = this.review(id);
    if (points.some((p) => config.sent?.includes(p)))
      throw new Error("A selected finding was already sent.");
    if (config.patch && (await this.stalePatch(sessionId, config)))
      throw new Error("The branch changed. Request a new review before returning points.");
    const { result } = this.read(task);
    const chosen = (result?.points ?? []).filter((point) => points.includes(point.number));
    if (chosen.length === 0 || chosen.length !== new Set(points).size) {
      throw new Error("Choose the points to send again.");
    }
    // What the reviewer read reaches the session through its points.
    this.host.carryUntrustedSources(id, sessionId);
    await this.host.sendToSession(sessionId, composeSecondOpinionMessage(config.reviewer, chosen), {
      messageId: randomUUID(),
      fromMainWindow,
    });
    const latest = this.review(id).config;
    this.host.saveConfig(id, {
      ...this.host.getTask(id)?.agentConfig,
      secondOpinion: {
        ...latest,
        sent: [...new Set([...(latest.sent ?? []), ...points])].sort((a, b) => a - b),
      },
    });
  }

  /** Most events are stored as a timeline step that names its own type beside it. */
  private events(taskId: string, types?: string[]): TaskEvent[] {
    return this.host
      .getEvents(taskId, types)
      .map((event) => ({ ...event, type: effectiveEventType(event) as TaskEvent["type"] }));
  }

  private assertNoneRunning(taskId: string): void {
    if (this.host.findReviews(taskId).some((review) => this.isActive(review))) {
      throw new Error("A second opinion is already being written for this session.");
    }
  }

  /** A review that a closed app left in the middle is not at work, whatever its status says. */
  private isActive(task: Task): boolean {
    return ACTIVE.has(task.status) && (this.starting.has(task.id) || this.host.isWorking(task.id));
  }

  private source(taskId: string, eventId: string) {
    const task = this.host.getTask(taskId);
    if (!task) throw new Error("This session no longer exists.");
    const refused = whyNoSecondOpinion(task);
    if (refused) throw new Error(refused);
    const workspace = this.host.getWorkspace(taskId);
    if (!workspace) throw new Error("This session's folder is not available.");
    const events = this.events(taskId);
    // The conversation can draw a turn's end in place of its last message, which says the same.
    const drawn = events.findIndex((event) => eventMatches(event, eventId));
    const reply = events
      .slice(0, drawn + 1)
      .reverse()
      .find(
        (event) => event.type === "assistant_message" && !isInternal(event) && messageOf(event),
      );
    if (!reply) throw new Error("This reply is no longer available.");
    return { task, workspace, events, reply };
  }

  private review(id: string): { task: Task; config: SecondOpinionConfig; sessionId: string } {
    const task = this.host.getTask(id);
    const config = task?.agentConfig?.secondOpinion;
    if (!task || !config || !task.branchFromTaskId) {
      throw new Error("This second opinion no longer exists.");
    }
    return { task, config, sessionId: task.branchFromTaskId };
  }

  /** The first turn is the review; every later one answers a question about it. */
  private read(task: Task) {
    const events = this.events(task.id, [
      "user_message",
      "assistant_message",
      "tool_call",
      "follow_up_failed",
    ]);
    const turns: { question: TaskEvent; events: TaskEvent[] }[] = [];
    for (const event of events) {
      if (event.type === "user_message") turns.push({ question: event, events: [] });
      else turns[turns.length - 1]?.events.push(event);
    }
    const answersOf = (turn: (typeof turns)[number]) =>
      turn.events.filter(
        (event) => event.type === "assistant_message" && !isInternal(event) && messageOf(event),
      );
    /** The reason a turn failed. Its last message then says so too, and is not an answer. */
    const failureOf = (turn: (typeof turns)[number] | undefined) => {
      const failed = turn?.events.find((event) => event.type === "follow_up_failed");
      const payload = failed?.payload as { userMessage?: unknown; error?: unknown } | undefined;
      const reason = payload?.userMessage || payload?.error;
      if (!failed) return undefined;
      return typeof reason === "string" ? reason : "The reviewer ended without an answer.";
    };
    const active = this.isActive(task);
    const review = turns[0];
    const answers = review ? answersOf(review) : [];
    // Notes before a tool call are replies too: the review is the one that gives the verdict.
    const verdict = [...answers].reverse().find((event) => parseSecondOpinion(messageOf(event)));
    const failure = failureOf(review);
    // An answer in another form counts only when the review ran to its end: one that was
    // stopped or failed on the way leaves a note such as "I'll read the file first".
    const ranToEnd = !failure && (turns.length > 1 || task.status === "completed");
    const answer = verdict ?? (ranToEnd ? answers[answers.length - 1] : undefined);
    const finished = Boolean(answer) && (!active || turns.length > 1);
    const text = finished && answer ? messageOf(answer) : undefined;
    const filesRead = new Set(
      (review?.events ?? []).flatMap((event) => {
        const payload = event.payload as { tool?: unknown; input?: { path?: unknown } } | undefined;
        return event.type === "tool_call" &&
          payload?.tool === "read_file" &&
          typeof payload.input?.path === "string"
          ? [payload.input.path]
          : [];
      }),
    ).size;
    const chat: SecondOpinionView["chat"] = turns.slice(1).flatMap((turn, index, all) => {
      const failed = failureOf(turn);
      const reply = failed ? undefined : answersOf(turn).pop();
      const working = active && index === all.length - 1;
      return [
        { id: turn.question.id, from: "person" as const, text: messageOf(turn.question) },
        ...(reply && !working
          ? [{ id: reply.id, from: "reviewer" as const, text: messageOf(reply) }]
          : []),
        ...(failed && !working
          ? [{ id: `${turn.question.id}-failed`, from: "app" as const, text: failed }]
          : []),
      ];
    });
    const last = chat[chat.length - 1];
    if (last?.from === "person" && !active && ENDED_EARLY.has(task.status)) {
      chat.push({
        id: `${last.id}-ended`,
        from: "app",
        text: task.status === "failed" && task.error ? task.error : "Stopped before the answer.",
      });
    }
    return {
      active,
      finished,
      text,
      result: text ? parseSecondOpinion(text) : null,
      filesRead,
      chat,
      failure,
      answering: active && turns.length > 1,
      ...(finished && review && answer
        ? { durationMs: Math.max(0, answer.timestamp - review.question.timestamp) }
        : {}),
    };
  }

  private async stalePatch(sessionId: string, config: SecondOpinionConfig) {
    try {
      const context = await this.host.getCandidate?.(sessionId);
      return !context || config.patch?.revision !== context.candidate.revision;
    } catch {
      return true;
    }
  }

  private async view(task: Task, knownRevision?: string): Promise<SecondOpinionView> {
    const { config, sessionId } = this.review(task.id);
    const { active, finished, failure, ...read } = this.read(task);
    const status: SecondOpinionStatus = finished
      ? "done"
      : active
        ? "running"
        : failure || task.status === "failed" || task.status === "completed"
          ? "failed"
          : "stopped";
    const workspace = finished ? this.host.getWorkspace(sessionId) : undefined;
    return {
      id: task.id,
      taskId: sessionId,
      eventId: config.eventId,
      replyId: config.replyId,
      reviewer: config.reviewer,
      ...(config.question ? { question: config.question } : {}),
      createdAt: task.createdAt,
      status,
      ...(status === "failed"
        ? { error: failure || task.error || "The reviewer ended without an answer." }
        : {}),
      ...read,
      sent: config.sent ?? [],
      ...(config.patch ? { patch: config.patch } : {}),
      stale: config.patch
        ? knownRevision
          ? knownRevision !== config.patch.revision
          : await this.stalePatch(sessionId, config)
        : workspace
          ? await filesChangedSince(workspace.path, config.files)
          : false,
    };
  }
}

/**
 * The reviewer's own settings. It keeps the session's limits (its access profile and ceilings,
 * a bot's folder and computer, connectors that are off) and gets nothing that would let it act:
 * `readOnlyExecution` turns off writing, commands, the network and approvals in the access
 * resolver, whatever the profile allows (security/access-profile-resolver.ts).
 */
export function reviewerConfig(
  source: AgentConfig | undefined,
  secondOpinion: SecondOpinionConfig,
): AgentConfig {
  const { reviewer } = secondOpinion;
  return {
    ...(source?.accessProfileId ? { accessProfileId: source.accessProfileId } : {}),
    ...(source?.accessCeilingProfileId
      ? { accessCeilingProfileId: source.accessCeilingProfileId }
      : {}),
    ...(source?.inheritedAccessCeilingProfileIds
      ? { inheritedAccessCeilingProfileIds: source.inheritedAccessCeilingProfileIds }
      : {}),
    ...(source?.inheritedBotWorksOn ? { inheritedBotWorksOn: source.inheritedBotWorksOn } : {}),
    ...(source?.botContained !== undefined ? { botContained: source.botContained } : {}),
    ...(source?.connectorsOff ? { connectorsOff: source.connectorsOff } : {}),
    conversationMode: "task",
    executionMode: "analyze",
    executionModeSource: "user",
    readOnlyExecution: true,
    permissionMode: "plan",
    shellAccess: false,
    autonomousMode: false,
    allowUserInput: false,
    // The review is about the work, not the person: none of their memory goes to the reviewer.
    retainMemory: false,
    verificationAgent: false,
    reviewPolicy: "off",
    entropySweepPolicy: "off",
    worktreeMode: "local",
    allowedTools: secondOpinion.patch ? [] : REVIEWER_TOOLS,
    toolRestrictions: getReadOnlyExecutionToolRestrictions(),
    ...(reviewer.runtime
      ? {
          externalRuntime: withClaudeCodeOptions(CLAUDE_CODE_RUNTIME_CONFIG, {
            model: reviewer.modelKey,
          }),
        }
      : { providerType: reviewer.providerType, modelKey: reviewer.modelKey, modelPinned: true }),
    secondOpinion,
  };
}
