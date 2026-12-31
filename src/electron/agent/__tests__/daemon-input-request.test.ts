import { describe, expect, it, vi } from "vitest";
import { AgentDaemon } from "../daemon";
import type { Task } from "../../../shared/types";

function createInMemoryInputRequestRepo(requestId: string) {
  const store = new Map<string, Any>();
  return {
    create: vi.fn((request: Any) => {
      const created = { id: requestId, ...request };
      store.set(requestId, created);
      return created;
    }),
    findPendingByTaskId: vi.fn((taskId: string) =>
      Array.from(store.values()).filter(
        (item) => item.taskId === taskId && item.status === "pending",
      ),
    ),
    findById: vi.fn((id: string) => store.get(id)),
    resolve: vi.fn((id: string, status: "submitted" | "dismissed", answers?: Any) => {
      const existing = store.get(id);
      if (!existing || existing.status !== "pending") return false;
      store.set(id, {
        ...existing,
        status,
        answers,
        resolvedAt: Date.now(),
      });
      return true;
    }),
    list: vi.fn(),
    __store: store,
  };
}

describe("AgentDaemon structured input requests", () => {
  it("creates a pending input request and resolves it on submit", async () => {
    const repo = createInMemoryInputRequestRepo("req-submit-1");
    const taskRepo = {
      findById: vi.fn().mockReturnValue({ id: "task-1", status: "paused" } satisfies Partial<Task>),
    };
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo,
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn(),
    } as Any;

    const requestPromise = AgentDaemon.prototype.requestUserInput.call(daemonLike, "task-1", {
      questions: [
        {
          header: "Mode",
          id: "delivery_mode",
          question: "How should this be delivered?",
          options: [
            { label: "Desktop + API (Recommended)", description: "Keep parity." },
            { label: "Desktop only", description: "Ship UI first." },
          ],
        },
      ],
    });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    expect(daemonLike.updateTask).toHaveBeenCalledWith("task-1", {
      status: "paused",
      terminalStatus: "needs_user_action",
      failureClass: undefined,
    });
    expect(repo.create).toHaveBeenCalled();

    const response = await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-submit-1",
      status: "submitted",
      answers: { delivery_mode: { optionLabel: "Desktop + API (Recommended)" } },
    });

    expect(response).toEqual({ status: "handled", requestId: "req-submit-1" });
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "assistant_message",
      expect.objectContaining({
        message: expect.stringContaining("You chose:"),
      }),
    );
    // Permission evaluation reads storage before the approval row is created (DB6).
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "assistant_message",
      expect.objectContaining({
        message: expect.stringContaining("- Mode: Desktop + API (Recommended)"),
      }),
    );
    await expect(requestPromise).resolves.toEqual(
      expect.objectContaining({ status: "submitted", requestId: "req-submit-1" }),
    );
  });

  it("records a question left without an answer as skipped", async () => {
    const repo = createInMemoryInputRequestRepo("req-skip-1");
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: { findById: vi.fn().mockReturnValue({ id: "task-1", status: "paused" }) },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn(),
    } as Any;
    const options = [
      { label: "Now", description: "Ship today." },
      { label: "Later", description: "Ship next week." },
    ];
    const requestPromise = AgentDaemon.prototype.requestUserInput.call(daemonLike, "task-1", {
      questions: [
        { header: "Mode", id: "mode", question: "How should this be delivered?", options },
        { header: "Timing", id: "timing", question: "When should it ship?", options },
      ],
    });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-skip-1",
      status: "submitted",
      answers: { timing: { optionLabel: "Later" } },
    });

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-1",
      "assistant_message",
      expect.objectContaining({ message: "You chose:\n- Mode: skipped\n- Timing: Later" }),
    );
    await expect(requestPromise).resolves.toEqual(
      expect.objectContaining({ answers: { timing: { optionLabel: "Later" } } }),
    );
  });

  it("surfaces a required approval as an assistant message and inline input", async () => {
    const repo = createInMemoryInputRequestRepo("req-approval-1");
    const runtime = {
      recordPermissionSuccess: vi.fn(),
      recordPermissionDenial: vi.fn(),
    };
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: {
        findById: vi.fn().mockReturnValue({ id: "task-approval", status: "executing" }),
      },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
    } as Any;
    daemonLike.requestUserInput = AgentDaemon.prototype.requestUserInput.bind(daemonLike);

    const approvalPromise = AgentDaemon.prototype["requestAssistantApproval"].call(
      daemonLike,
      "task-approval",
      "external_service",
      "Allow web_fetch to send this request?",
      {
        tool: "http_request",
        permissionPrompt: { scopePreview: "domain api.example.com" },
      },
      runtime,
      "domain:http_request:api.example.com",
    );
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-approval",
      "assistant_message",
      expect.objectContaining({
        source: "assistant_approval_request",
        message: expect.stringContaining("I need your decision"),
      }),
    );
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        questions: [
          expect.objectContaining({
            id: "approval_decision",
            options: [
              expect.objectContaining({ label: "Deny" }),
              expect.objectContaining({ label: "Allow once" }),
            ],
          }),
        ],
      }),
    );

    const response = await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-approval-1",
      status: "submitted",
      answers: { approval_decision: { optionLabel: "Allow once" } },
    });

    expect(response).toEqual({ status: "handled", requestId: "req-approval-1" });
    await expect(approvalPromise).resolves.toBe(true);
    expect(runtime.recordPermissionSuccess).toHaveBeenCalledWith(
      "domain:http_request:api.example.com",
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-approval",
      "approval_granted",
      expect.objectContaining({
        requestId: "req-approval-1",
        assistantInput: true,
      }),
    );
  });

  it.each([
    [
      "a typed reply",
      { otherText: "Don't install anything; use run_applescript with Pages." },
      true,
    ],
    ["a plain denial", { optionLabel: "Deny" }, false],
  ])("denies on %s and relays only typed text to the task", async (label, answer, relayed) => {
    const requestId = `req-approval-reply-${label.replace(/\W+/g, "-")}`;
    const repo = createInMemoryInputRequestRepo(requestId);
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: {
        findById: vi.fn().mockReturnValue({ id: "task-reply", status: "executing" }),
      },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn().mockResolvedValue({ queued: true }),
    } as Any;
    daemonLike.requestUserInput = AgentDaemon.prototype.requestUserInput.bind(daemonLike);
    daemonLike.relayApprovalReply = AgentDaemon.prototype["relayApprovalReply"].bind(daemonLike);

    const approvalPromise = AgentDaemon.prototype["requestAssistantApproval"].call(
      daemonLike,
      "task-reply",
      "run_command",
      "Approve this shell command?",
      { tool: "run_command", command: "brew install --cask libreoffice" },
      null,
      "run_command",
    );
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId,
      status: "submitted",
      answers: { approval_decision: answer },
    });

    await expect(approvalPromise).resolves.toBe(false);
    if (relayed) {
      expect(daemonLike.sendMessage).toHaveBeenCalledWith(
        "task-reply",
        expect.stringContaining("Don't install anything; use run_applescript with Pages."),
        undefined,
        undefined,
        // The reply was typed on this task's approval card.
        {
          deliveryMode: "follow_up",
          messageSource: "user",
          messageId: expect.any(String),
          textProvenance: "user_typed",
        },
      );
    } else {
      expect(daemonLike.sendMessage).not.toHaveBeenCalled();
    }
  });

  it.each([
    ["the shorter window of a Full access session", 15 * 60_000, "within 15 minutes", 1],
    ["the usual window", undefined, "within 24 hours", 0],
  ])("counts silence as a no after %s", async (_, answerWithinMs, words, told) => {
    vi.useFakeTimers();
    try {
      const repo = createInMemoryInputRequestRepo("req-silence");
      const task = { id: "task-silence", status: "executing" };
      const daemonLike = {
        inputRequestRepo: repo,
        taskRepo: { findById: vi.fn().mockReturnValue(task) },
        pendingInputRequests: new Map(),
        updateTask: vi.fn(),
        logEvent: vi.fn(),
      } as Any;
      daemonLike.requestUserInput = AgentDaemon.prototype.requestUserInput.bind(daemonLike);
      const onUnanswered = vi.fn();
      const answer = vi.fn();
      const waiting = AgentDaemon.prototype["requestAssistantApproval"]
        .call(
          daemonLike,
          "task-silence",
          "run_command",
          "Run this?",
          { tool: "run_command", command: "rm -rf film", answerWithinMs },
          null,
          "run_command",
          undefined,
          undefined,
          undefined,
          answerWithinMs ? onUnanswered : undefined,
        )
        .then(answer);
      await vi.advanceTimersByTimeAsync((answerWithinMs ?? 24 * 60 * 60_000) - 1000);
      expect(answer).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      await waiting;
      expect(answer).toHaveBeenCalledWith(false);
      expect(onUnanswered).toHaveBeenCalledTimes(told);
      expect(daemonLike.logEvent).toHaveBeenCalledWith(
        "task-silence",
        "approval_denied",
        expect.objectContaining({ reason: "timeout", message: expect.stringContaining(words) }),
      );
      expect(daemonLike.updateTask).toHaveBeenLastCalledWith(
        "task-silence",
        expect.objectContaining({ status: "executing" }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("rejects the waiting promise when input request is dismissed", async () => {
    const repo = createInMemoryInputRequestRepo("req-dismiss-1");
    const taskRepo = {
      findById: vi.fn().mockReturnValue({ id: "task-2", status: "paused" } satisfies Partial<Task>),
    };
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo,
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn(),
    } as Any;

    const requestPromise = AgentDaemon.prototype.requestUserInput.call(daemonLike, "task-2", {
      questions: [
        {
          header: "Scope",
          id: "scope_choice",
          question: "Select scope",
          options: [
            { label: "Wide (Recommended)", description: "Cover all surfaces." },
            { label: "Narrow", description: "Only desktop." },
          ],
        },
      ],
    });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    const response = await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-dismiss-1",
      status: "dismissed",
    });

    expect(response).toEqual({ status: "handled", requestId: "req-dismiss-1" });
    await expect(requestPromise).rejects.toThrow(/dismissed/i);
  });

  it("does not update task status or replay input when task is already terminal", async () => {
    const repo = createInMemoryInputRequestRepo("req-terminal-1");
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: {
        findById: vi
          .fn()
          .mockReturnValue({ id: "task-3", status: "cancelled" } satisfies Partial<Task>),
      },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn(),
    } as Any;

    const requestPromise = AgentDaemon.prototype.requestUserInput.call(daemonLike, "task-3", {
      questions: [
        {
          header: "Scope",
          id: "scope_choice",
          question: "Select scope",
          options: [
            { label: "Wide (Recommended)", description: "Cover all surfaces." },
            { label: "Narrow", description: "Only desktop." },
          ],
        },
      ],
    });
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();

    const response = await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-terminal-1",
      status: "submitted",
      answers: { scope_choice: { optionLabel: "Narrow" } },
    });

    expect(response).toEqual({ status: "handled", requestId: "req-terminal-1" });
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-3",
      "input_request_resolved",
      expect.objectContaining({
        requestId: "req-terminal-1",
        status: "submitted",
        terminalTask: true,
      }),
    );
    // Permission evaluation reads storage before the approval row is created (DB6).
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    expect(daemonLike.updateTask).toHaveBeenCalledTimes(1);
    expect(daemonLike.updateTask).toHaveBeenCalledWith("task-3", {
      status: "paused",
      terminalStatus: "needs_user_action",
      failureClass: undefined,
    });
    expect(daemonLike.sendMessage).not.toHaveBeenCalled();
    await expect(requestPromise).rejects.toThrow(/already terminal/i);
  });

  it("replays a submitted durable input request through task recovery after restart", async () => {
    const repo = createInMemoryInputRequestRepo("req-restart-1");
    repo.__store.set("req-restart-1", {
      id: "req-restart-1",
      taskId: "task-restart",
      questions: [],
      status: "pending",
      requestedAt: Date.now(),
    });
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: {
        findById: vi.fn().mockReturnValue({ id: "task-restart", status: "paused" }),
      },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      resumeTaskAfterDurableWait: vi.fn().mockResolvedValue(undefined),
    } as Any;

    const response = await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId: "req-restart-1",
      status: "submitted",
      answers: { choice: { optionLabel: "Continue" } },
    });

    expect(response).toEqual({ status: "handled", requestId: "req-restart-1" });
    expect(daemonLike.resumeTaskAfterDurableWait).toHaveBeenCalledWith(
      "task-restart",
      expect.stringContaining("Structured input response for request req-restart-1"),
    );
  });

  it("fails pending approval rows closed while rehydrating ordinary input rows", async () => {
    const previousPromptMode = process.env.COWORK_APPROVAL_PROMPTS;
    process.env.COWORK_APPROVAL_PROMPTS = "off";
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      approvalRepo: {
        findPending: vi.fn().mockReturnValue([
          {
            id: "approval-1",
            taskId: "task-approval",
            type: "network_access",
            status: "pending",
          },
        ]),
        update: vi.fn(),
      },
      inputRequestRepo: {
        list: vi
          .fn()
          .mockReturnValue([{ id: "request-1", taskId: "task-input", status: "pending" }]),
      },
      taskRepo: {
        findById: vi.fn((taskId: string) => ({
          id: taskId,
          status: "executing",
          terminalStatus: undefined,
        })),
        update: vi.fn(),
      },
      findRecoverableResponsibilityActionReviewInput: vi.fn().mockResolvedValue(undefined),
      logEvent: vi.fn(),
    }) as Any;

    try {
      await AgentDaemon.prototype["reconcileDurableWaitsOnStartup"].call(daemonLike);
    } finally {
      if (previousPromptMode === undefined) delete process.env.COWORK_APPROVAL_PROMPTS;
      else process.env.COWORK_APPROVAL_PROMPTS = previousPromptMode;
    }

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-approval",
      expect.objectContaining({ status: "failed", terminalStatus: "failed" }),
    );
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-input",
      expect.objectContaining({ status: "paused", terminalStatus: "needs_user_action" }),
    );
    expect(daemonLike.approvalRepo.update).toHaveBeenCalledWith("approval-1", "denied");
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-approval",
      "approval_denied",
      expect.objectContaining({ recoveredAfterRestart: true }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-input",
      "input_wait_rehydrated",
      expect.anything(),
    );
  });

  it("reconciles pending approvals and inputs read through the async storage facades", async () => {
    // The approval and input-request repositories are async facades (storage slice A):
    // their pending lists arrive as promises.
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      approvalRepo: {
        findAllPending: vi.fn().mockResolvedValue([
          {
            id: "approval-async",
            taskId: "task-async",
            type: "run_command",
            details: {},
            status: "pending",
          },
        ]),
        update: vi.fn().mockResolvedValue(undefined),
      },
      inputRequestRepo: {
        findAllPending: vi.fn().mockResolvedValue([]),
        resolve: vi.fn().mockResolvedValue(true),
      },
      taskRepo: {
        findByStatus: vi.fn().mockReturnValue([]),
        findById: vi.fn().mockReturnValue({ id: "task-async", status: "executing" }),
        update: vi.fn(),
      },
      findRecoverableResponsibilityActionReviewInput: vi.fn().mockResolvedValue(undefined),
      logEvent: vi.fn(),
    }) as Any;

    await AgentDaemon.prototype["reconcileDurableWaitsOnStartup"].call(daemonLike);

    expect(daemonLike.approvalRepo.findAllPending).toHaveBeenCalled();
    expect(daemonLike.inputRequestRepo.findAllPending).toHaveBeenCalled();
    // The pending approval was processed, whichever way the approval policy routes it.
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith("task-async", expect.anything());
  });

  it("fails assistant approval cards closed instead of rehydrating them after restart", async () => {
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      approvalRepo: {
        findAllPending: vi.fn().mockReturnValue([]),
        findPendingByTaskId: vi.fn().mockReturnValue([]),
      },
      inputRequestRepo: {
        findAllPending: vi.fn().mockReturnValue([
          {
            id: "request-approval-restart",
            taskId: "task-approval-restart",
            status: "pending",
            requestedAt: Date.now(),
            questions: [
              {
                header: "Permission",
                id: "approval_decision",
                question: "Continue?",
                options: [
                  { label: "Deny", description: "Stop." },
                  { label: "Allow once", description: "Continue once." },
                ],
              },
            ],
          },
        ]),
        resolve: vi.fn().mockResolvedValue(true),
      },
      taskRepo: {
        findByStatus: vi.fn().mockReturnValue([]),
        findById: vi.fn().mockReturnValue({
          id: "task-approval-restart",
          status: "paused",
          terminalStatus: "needs_user_action",
        }),
        update: vi.fn(),
      },
      logEvent: vi.fn(),
    }) as Any;

    await AgentDaemon.prototype["reconcileDurableWaitsOnStartup"].call(daemonLike);

    expect(daemonLike.inputRequestRepo.resolve).toHaveBeenCalledWith(
      "request-approval-restart",
      "dismissed",
    );
    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-approval-restart",
      expect.objectContaining({ status: "failed", terminalStatus: "failed" }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-approval-restart",
      "approval_denied",
      expect.objectContaining({
        reason: "assistant_approval_failed_closed_after_restart",
        recoveredAfterRestart: true,
      }),
    );
  });

  it("reopens a checkout whose auto-commit was cut off by a restart", async () => {
    const saving = (id: string) => ({ id, status: "completed", worktreeStatus: "committing" });
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findByStatus: vi
          .fn()
          .mockReturnValue([
            saving("task-saving"),
            saving("task-protected"),
            { id: "task-merged", status: "completed", worktreeStatus: "merged" },
          ]),
        findById: vi.fn(),
        update: vi.fn(),
      },
      approvalRepo: { findPending: vi.fn().mockReturnValue([]) },
      inputRequestRepo: { list: vi.fn().mockReturnValue([]) },
      logEvent: vi.fn(),
    }) as Any;

    await AgentDaemon.prototype["reconcileDurableWaitsOnStartup"].call(
      daemonLike,
      new Set(["task-protected"]),
    );

    expect(daemonLike.taskRepo.update.mock.calls).toEqual([
      ["task-saving", { worktreeStatus: "active" }],
    ]);
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-saving",
      "worktree_ready",
      expect.anything(),
    );
  });

  it("keeps a merged task merged when its checkout is removed", () => {
    const task = { id: "task-1", worktreeStatus: "active" };
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findById: () => task,
        update: (_id: string, change: object) => Object.assign(task, change),
      },
      activeTasks: new Map(),
      dropIdleExecutor: vi.fn(),
      logEvent: vi.fn(),
    }) as Any;

    daemonLike.markWorktreeClosed("task-1", "merged", "a".repeat(40));
    daemonLike.markWorktreeClosed("task-1", "cleaned");
    expect(task.worktreeStatus).toBe("merged");

    task.worktreeStatus = "active";
    daemonLike.markWorktreeClosed("task-1", "cleaned");
    expect(task.worktreeStatus).toBe("cleaned");

    // Merged on GitHub: the checkout goes first, the files arrive with a later pull.
    daemonLike.markWorktreeClosed("task-1", "cleaned", undefined, 42);
    expect(daemonLike.logEvent).toHaveBeenLastCalledWith("task-1", "worktree_cleaned", {
      pullRequest: 42,
      message: "Pull request #42 was merged. Removed its checkout.",
    });
    daemonLike.markWorktreeClosed("task-1", "merged", "b".repeat(40), 42);
    expect(task.worktreeStatus).toBe("merged");
    expect(daemonLike.logEvent).toHaveBeenLastCalledWith(
      "task-1",
      "worktree_merged",
      expect.objectContaining({ message: "The project folder has pull request #42 now." }),
    );
  });

  it("preserves work without requeuing a task when only verification was interrupted", async () => {
    const daemonLike = Object.assign(Object.create(AgentDaemon.prototype), {
      taskRepo: {
        findByStatus: vi.fn().mockReturnValue([
          {
            id: "task-verification",
            status: "blocked",
            terminalStatus: "awaiting_verification",
          },
        ]),
        findById: vi.fn().mockReturnValue({
          id: "task-verification",
          status: "blocked",
          terminalStatus: "awaiting_verification",
        }),
        update: vi.fn(),
      },
      approvalRepo: { findPending: vi.fn().mockReturnValue([]) },
      inputRequestRepo: { list: vi.fn().mockReturnValue([]) },
      logEvent: vi.fn(),
    }) as Any;

    await AgentDaemon.prototype["reconcileDurableWaitsOnStartup"].call(daemonLike);

    expect(daemonLike.taskRepo.update).toHaveBeenCalledWith(
      "task-verification",
      expect.objectContaining({
        status: "failed",
        terminalStatus: "failed",
        failureClass: "required_verification",
      }),
    );
    expect(daemonLike.logEvent).toHaveBeenCalledWith(
      "task-verification",
      "verification_wait_rehydrated",
      expect.anything(),
    );
  });
});

describe("AgentDaemon calendar action card receipts", () => {
  const actionCard = {
    kind: "calendar_event",
    provider: "google_calendar",
    operation: "create",
    title: "Proposal review with Sophie",
    attendees: ["sophie@example.com"],
    attendeesOmitted: 0,
  };

  let requestCount = 0;
  async function answer(answers: Any) {
    // Responses are idempotent per request id, so each case answers its own request.
    const requestId = `req-card-${(requestCount += 1)}`;
    const repo = createInMemoryInputRequestRepo(requestId);
    const daemonLike = {
      inputRequestRepo: repo,
      taskRepo: {
        findById: vi
          .fn()
          .mockReturnValue({ id: "task-1", status: "paused" } satisfies Partial<Task>),
      },
      pendingInputRequests: new Map(),
      updateTask: vi.fn(),
      logEvent: vi.fn(),
      sendMessage: vi.fn(),
    } as Any;
    void AgentDaemon.prototype.requestUserInput
      .call(daemonLike, "task-1", {
        questions: [
          {
            header: "Permission",
            id: "approval_decision",
            question: "Create a Google Calendar event. Do you want CoWork OS to continue?",
            actionCard,
            options: [
              { label: "Deny", description: "Stop." },
              { label: "Allow once", description: "Continue once." },
            ],
          },
        ],
      } as Any)
      .catch(() => undefined);
    for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    await AgentDaemon.prototype.respondToInputRequest.call(daemonLike, {
      requestId,
      status: "submitted",
      answers,
    });
    const call = daemonLike.logEvent.mock.calls.find(
      ([, type, payload]: Any[]) =>
        type === "assistant_message" && payload?.source === "structured_input_selection",
    );
    return call?.[2];
  }

  it("records the card and an approval taken from an offered option", async () => {
    const payload = await answer({ approval_decision: { optionLabel: "Allow once" } });
    expect(payload.actionCard).toMatchObject({ title: "Proposal review with Sophie" });
    expect(payload.actionCardApproved).toBe(true);
  });

  it("records a denial with the reply the person typed", async () => {
    const payload = await answer({ approval_decision: { otherText: "Make it 10:00 instead" } });
    expect(payload.actionCardApproved).toBe(false);
    expect(payload.actionCardReply).toBe("Make it 10:00 instead");
  });

  it("never counts an allow label the card did not offer", async () => {
    const payload = await answer({ approval_decision: { optionLabel: "Always allow" } });
    expect(payload.actionCardApproved).toBe(false);
  });
});
