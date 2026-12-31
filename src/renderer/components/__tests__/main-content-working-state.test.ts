import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { EventType, Task, TaskEvent, Workspace } from "../../../shared/types";
import {
  collectInlineRunCommandSessionIds,
  composeMessageWithAttachments,
  deriveAgentReasoningPanelState,
  deriveTaskHeaderPresentation,
  estimateTaskFeedRowHeight,
  formatStepFailedTitleForDisplay,
  formatTimelineErrorTitleForDisplay,
  getWorkspaceStatusFolderLabel,
  getInlinePreviewKindForGeneratedFile,
  getInlinePreviewKindForTaskEvent,
  getAutoScrollTargetTop,
  getBotTranscriptSpeaker,
  getBootstrapProgressTitle,
  getDefaultTranscriptMode,
  hasInactiveStringSetEntries,
  isCompletionSummaryCoveredByAssistantEvent,
  pruneStringSetToActiveIds,
  selectVisibleTaskFeedRows,
  shouldCreateFreshTaskForSend,
  shouldSuppressInitialPromptUserEvent,
  shouldShowBootstrapProgressRow,
  shouldScheduleAutoScrollWrite,
  TaskAutomationModal,
  TaskSessionLineageFooter,
} from "../MainContent";
import { titleFromRequest } from "../../../shared/session-title";
import { AgentReasoningPanel } from "../MainContent/MainContent";
import {
  hasAgentReasoningPanelContent,
  type AgentReasoningPanelState,
} from "../MainContent/task-feed-logic";
import { findInitialPromptEventId } from "../MainContent/task-event-presentation";
import { shouldShowCancelledTaskBanner } from "../../utils/bot-conversations";
import { isTaskActivelyWorking } from "../../utils/task-working-state";
import {
  buildTaskAutomationCronJobCreate,
  buildTaskAutomationSchedule,
  buildTaskRoutineCreate,
  TASK_AUTOMATION_TEMPLATES,
} from "../task-automation-utils";

const mainContentPath = fileURLToPath(new URL("../MainContent/MainContent.tsx", import.meta.url));
const conversationFlowPath = fileURLToPath(
  new URL("../MainContent/TaskConversationFlow.tsx", import.meta.url),
);
const mainContentStylesPath = fileURLToPath(
  new URL("../MainContent/main-content.css", import.meta.url),
);
const messageUiPath = fileURLToPath(new URL("../MainContent/message-ui.tsx", import.meta.url));
const appPath = fileURLToPath(new URL("../../App.tsx", import.meta.url));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("shouldCreateFreshTaskForSend", () => {
  it("forces a fresh task for deterministic app shortcut handling even when a task is selected", () => {
    expect(
      shouldCreateFreshTaskForSend({
        executionMode: "execute",
        selectedTaskId: "task-1",
        selectedTaskExecutionMode: "execute",
        forceFreshTask: true,
      }),
    ).toBe(true);
  });
});

describe("shouldShowCancelledTaskBanner", () => {
  it("hides the generic cancellation banner when the bot header owns status", () => {
    expect(
      shouldShowCancelledTaskBanner({
        taskStatus: "cancelled",
        isBotConversation: true,
      }),
    ).toBe(false);
  });

  it("keeps cancellation visible for ordinary tasks", () => {
    expect(
      shouldShowCancelledTaskBanner({
        taskStatus: "cancelled",
        isBotConversation: false,
      }),
    ).toBe(true);
    expect(
      shouldShowCancelledTaskBanner({
        taskStatus: "cancelled",
        isBotConversation: true,
      }),
    ).toBe(false);
  });
});

describe("formatStepFailedTitleForDisplay", () => {
  it("uses a concise title when the failure reason duplicates the step description", () => {
    expect(
      formatStepFailedTitleForDisplay({
        step: { description: "Unable to access workspace path." },
        reason: "Unable to access workspace path.",
      }),
    ).toBe("Step failed");
  });

  it("summarizes completion guard failures instead of echoing the full detail", () => {
    expect(
      formatStepFailedTitleForDisplay({
        step: {
          description:
            "Task missing verification evidence: no completed review/verification step or review-backed conclusion was detected.",
        },
        reason:
          "Task missing verification evidence: no completed review/verification step or review-backed conclusion was detected.",
      }),
    ).toBe("Verification evidence missing");
  });

  it("keeps useful step context when the reason adds new detail", () => {
    expect(
      formatStepFailedTitleForDisplay({
        step: { description: "Run the browser QA pass and capture screenshots" },
        reason: "Playwright timed out waiting for localhost.",
      }),
    ).toBe("Step failed: Run the browser QA pass and capture screenshots");
  });
});

describe("formatTimelineErrorTitleForDisplay", () => {
  it("summarizes wrapped completion guard errors", () => {
    expect(
      formatTimelineErrorTitleForDisplay(
        "Task execution failed: Error: Task missing verification evidence: no completed review/verification step or review-backed conclusion was detected.",
      ),
    ).toBe("Verification evidence missing");
  });
});

describe("completion summary delivery", () => {
  it("shows the complete assistant event when an older completion summary is clipped", () => {
    const fullResponse = `${"A".repeat(350)}\nFinal conclusion: the report is complete.`;
    const clippedSummary = `${fullResponse.slice(0, 300)}...`;
    const rows = [
      {
        kind: "timeline",
        key: "assistant-final",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "assistant-final",
        revision: "assistant-final",
        item: {
          kind: "event",
          event: makeEvent("assistant-final", 100, "timeline_step_updated", {
            legacyType: "assistant_message",
            internal: false,
            message: fullResponse,
          }),
        },
      },
      {
        kind: "timeline",
        key: "completion-final",
        estimatedHeight: 100,
        timelineIndex: 1,
        visiblePerfEventId: "completion-final",
        revision: "completion-final",
        item: {
          kind: "event",
          event: makeEvent("completion-final", 200, "timeline_step_finished", {
            legacyType: "task_completed",
            resultSummary: clippedSummary,
          }),
        },
      },
    ] as Any[];

    expect(
      isCompletionSummaryCoveredByAssistantEvent(
        (rows[1] as Any).item.event,
        (rows[0] as Any).item.event,
      ),
    ).toBe(true);

    const result = selectVisibleTaskFeedRows(rows, "delivery");
    expect(result.visibleFeedRows.map((row) => row.key)).toEqual(["assistant-final"]);
    expect(result.hiddenLiveFeedRowCount).toBe(0);
  });

  it("does not hide a clipped completion that carries an action-required state", () => {
    const fullResponse = `${"A".repeat(350)}\nFinal conclusion: the report is complete.`;
    const assistantEvent = makeEvent("assistant-final", 100, "assistant_message", {
      internal: false,
      message: fullResponse,
    });
    const completionEvent = makeEvent("completion-final", 200, "task_completed", {
      resultSummary: `${fullResponse.slice(0, 300)}...`,
      terminalStatus: "needs_user_action",
      pendingChecklist: ["Open the generated report"],
    });

    expect(isCompletionSummaryCoveredByAssistantEvent(completionEvent, assistantEvent)).toBe(false);
  });

  it("keeps a reconciliation warning even if the assistant claims the same result", () => {
    const message = "A".repeat(350);
    const assistant = makeEvent("assistant-final", 100, "assistant_message", { message });
    const completion = makeEvent("completion-final", 200, "task_completed", {
      resultSummary: message,
      terminalStatus: "ok",
      outcomeReason: "tool_outcome_unknown",
    });
    expect(isCompletionSummaryCoveredByAssistantEvent(completion, assistant)).toBe(false);
  });

  it("does not pair completion and assistant events from different tasks", () => {
    const fullResponse = `${"A".repeat(350)}\nFinal conclusion: the report is complete.`;
    const assistantEvent = makeEvent("assistant-final", 100, "assistant_message", {
      internal: false,
      message: fullResponse,
    });
    const completionEvent = {
      ...makeEvent("completion-final", 200, "task_completed", {
        resultSummary: `${fullResponse.slice(0, 300)}...`,
      }),
      taskId: "another-task",
    } as TaskEvent;

    expect(isCompletionSummaryCoveredByAssistantEvent(completionEvent, assistantEvent)).toBe(false);
  });
});

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "task-1",
    title: "Test task",
    prompt: "Test prompt",
    status: "executing",
    createdAt: 0,
    updatedAt: 0,
    executionMode: "execute",
    ...overrides,
  } as Task;
}

function makeEvent(
  id: string,
  timestamp: number,
  type: TaskEvent["type"],
  payload: Record<string, unknown> = {},
): TaskEvent {
  return {
    id,
    taskId: "task-1",
    timestamp,
    type,
    payload,
  } as TaskEvent;
}

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "workspace-1",
    name: "Workspace",
    path: "/workspace",
    createdAt: 1,
    permissions: {
      read: true,
      write: true,
      delete: false,
      network: false,
      shell: false,
    },
    ...overrides,
  };
}

describe("getWorkspaceStatusFolderLabel", () => {
  it("shows only the final folder name for workspace paths", () => {
    expect(
      getWorkspaceStatusFolderLabel(
        makeWorkspace({ path: "/Users/alex/Downloads/app/cowork", name: "Custom name" }),
      ),
    ).toBe("cowork");
    expect(getWorkspaceStatusFolderLabel(makeWorkspace({ path: "C:\\Users\\alex\\cowork" }))).toBe(
      "cowork",
    );
  });

  it("keeps temp and missing workspace fallbacks", () => {
    expect(getWorkspaceStatusFolderLabel(makeWorkspace({ isTemp: true }))).toBe("Work in a folder");
    expect(getWorkspaceStatusFolderLabel(null)).toBe("No folder selected");
  });
});

describe("shouldSuppressInitialPromptUserEvent", () => {
  const initialPrompt = "Research and compare two GitHub repositories.\nStep 1: collect stats.";

  it("suppresses a timeline v2 user_message that repeats the anchored task prompt", () => {
    const event = makeEvent("user-event", 11_000, "timeline_step_updated", {
      legacyType: "user_message",
      message: initialPrompt,
    });

    expect(
      shouldSuppressInitialPromptUserEvent({
        event,
        initialPromptEventId: null,
        trimmedPrompt: initialPrompt,
        taskCreatedAt: 10_000,
      }),
    ).toBe(true);
  });

  it("suppresses a message the app wrote to wake the task", () => {
    const event = makeEvent("wake", 90_000, "user_message", {
      message: "The gpu_job event you were waiting for arrived.",
      hidden: true,
    });
    const params = { event, initialPromptEventId: null, trimmedPrompt: initialPrompt };
    expect(shouldSuppressInitialPromptUserEvent(params)).toBe(true);
  });

  it("keeps later follow-up messages even when they happen to repeat the original prompt", () => {
    const event = makeEvent("follow-up", 90_000, "timeline_step_updated", {
      legacyType: "user_message",
      message: initialPrompt,
    });

    expect(
      shouldSuppressInitialPromptUserEvent({
        event,
        initialPromptEventId: null,
        trimmedPrompt: initialPrompt,
        taskCreatedAt: 10_000,
      }),
    ).toBe(false);
  });

  it.each([
    ["starts with the opening prompt", `${initialPrompt} Then repeat it.`],
    ["repeats the opening prompt", initialPrompt],
  ])("keeps a follow-up sent within the first minute that %s", (_case, message) => {
    const opening = makeEvent("opening", 10_100, "user_message", { message: initialPrompt });
    const followUp = makeEvent("follow-up", 13_000, "user_message", {
      message,
      deliveryMode: "follow_up",
      messageId: "message-1",
    });
    const initialPromptEventId = findInitialPromptEventId([opening, followUp], initialPrompt);
    const isHidden = (event: TaskEvent) =>
      shouldSuppressInitialPromptUserEvent({
        event,
        initialPromptEventId,
        trimmedPrompt: initialPrompt,
        taskCreatedAt: 10_000,
      });

    expect(initialPromptEventId).toBe("opening");
    expect([opening, followUp].map(isHidden)).toEqual([true, false]);
    // Only the latest part of a long session is loaded, without its opening message.
    expect(findInitialPromptEventId([followUp], initialPrompt)).toBeNull();
  });

  it("finds an opening message that goes on after the prompt shown for it", () => {
    const opening = makeEvent("opening", 10_100, "user_message", {
      message: `${initialPrompt}\n\nAdded context`,
    });
    expect(findInitialPromptEventId([opening], initialPrompt)).toBe("opening");
    expect(findInitialPromptEventId([opening], "")).toBeNull();
  });
});

describe("getBotTranscriptSpeaker", () => {
  it("attributes teammate messages to the sender instead of the user", () => {
    expect(
      getBotTranscriptSpeaker(
        makeEvent("teammate-message", 1_000, "user_message", {
          messageSource: "agent",
          senderLabel: "Scribe — Author and Publisher",
        }),
      ),
    ).toBe("Scribe — Author and Publisher");
    expect(getBotTranscriptSpeaker(makeEvent("human-message", 1_001, "user_message"))).toBe("You");
  });

  it("uses a stable fallback when a legacy teammate receipt has no sender label", () => {
    expect(
      getBotTranscriptSpeaker(
        makeEvent("legacy-teammate-message", 1_002, "user_message", {
          messageSource: "agent",
        }),
      ),
    ).toBe("Teammate");
  });
});

describe("task automation creation", () => {
  it("renders the modal with task-derived defaults", () => {
    const task = makeTask({
      id: "task-123",
      title: "Task menu automation",
      prompt: "Turn this task into a recurring check",
      workspaceId: "workspace-1",
    });
    const html = renderToStaticMarkup(
      React.createElement(TaskAutomationModal, {
        task,
        workspace: makeWorkspace(),
        defaultName: "Task menu automation",
        defaultPrompt: "Turn this task into a recurring check",
        deeplink: "cowork://tasks/task-123",
        onClose: vi.fn(),
      }),
    );

    expect(html).toContain("Create routine");
    expect(html).toContain("Task menu automation");
    expect(html).toContain("Turn this task into a recurring check");
    expect(html).toContain("Manual");
  });

  it("builds the default Every 30m scheduled job payload from a task", () => {
    const task = makeTask({
      id: "task-123",
      title: "Review recent failures",
      prompt: "Look at the failing tests",
      workspaceId: "workspace-1",
    });
    const schedule = buildTaskAutomationSchedule("every30m", "");

    expect(schedule).toMatchObject({
      kind: "every",
      everyMs: 30 * 60 * 1000,
    });
    // The previewing scheduler supplies the anchor from its own clock.
    expect(schedule).not.toHaveProperty("anchorMs");
    expect(
      buildTaskAutomationCronJobCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Look at the failing tests",
        runMode: "chat",
        schedule: schedule!,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      name: "Review recent failures",
      description: "Created from task task-123 (cowork://tasks/task-123)",
      enabled: true,
      accessProfileId: "ask_for_approval",
      allowUserInput: false,
      deleteAfterRun: false,
      schedule,
      workspaceId: "workspace-1",
      taskTitle: "Review recent failures",
    });
  });

  it("builds a routine payload from a task session", () => {
    const task = makeTask({
      id: "task-123",
      title: "Review recent failures",
      prompt: "Look at the failing tests",
      workspaceId: "workspace-1",
      sessionId: "session-1",
    });
    const schedule = { kind: "cron", expr: "0 9 * * *", tz: "Europe/Lisbon" } as const;
    const expectedNextRunAtMs = Date.parse("2026-07-07T08:00:00Z");

    expect(
      buildTaskRoutineCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Look at the failing tests",
        runMode: "chat",
        triggerPreset: "daily",
        schedule,
        expectedNextRunAtMs,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      name: "Review recent failures",
      enabled: true,
      workspaceId: "workspace-1",
      expectedNextRunAtMs,
      executionTarget: { kind: "workspace" },
      contextBindings: {
        metadata: {
          source: "task_session",
          sourceTaskId: "task-123",
          sourceSessionId: "session-1",
        },
      },
      outputs: [{ kind: "task_only" }],
      triggers: [
        { type: "schedule", enabled: true, schedule },
        { type: "manual", enabled: true },
      ],
    });
  });

  it("builds thread follow-up automation payloads when requested", () => {
    const task = makeTask({
      id: "task-123",
      title: "Review recent failures",
      workspaceId: "workspace-1",
      sessionId: "session-1",
    });
    const schedule = buildTaskAutomationSchedule("hourly", "")!;

    expect(
      buildTaskRoutineCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Check again in this thread",
        runMode: "chat",
        targetMode: "thread_follow_up",
        triggerPreset: "hourly",
        schedule,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      contextBindings: {
        metadata: {
          automationRunMode: "thread_follow_up",
          runMode: "thread_follow_up",
          targetTaskId: "task-123",
          threadAutomation: "true",
        },
      },
    });

    expect(
      buildTaskAutomationCronJobCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Check again in this thread",
        runMode: "chat",
        targetMode: "thread_follow_up",
        schedule,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      runMode: "thread_follow_up",
      targetTaskId: "task-123",
      threadAutomation: {
        sourceTaskId: "task-123",
        sourceTaskTitle: "Review recent failures",
        sourceLink: "cowork://tasks/task-123",
        wakeObjective: "Check again in this thread",
      },
    });
  });

  it("forces worktree automations to create a new task even when thread follow-up is requested", () => {
    const task = makeTask({
      id: "task-123",
      title: "Review recent failures",
      workspaceId: "workspace-1",
      sessionId: "session-1",
    });
    const schedule = buildTaskAutomationSchedule("hourly", "")!;

    expect(
      buildTaskRoutineCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Run in a worktree",
        runMode: "worktree",
        targetMode: "thread_follow_up",
        triggerPreset: "hourly",
        schedule,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      executionTarget: { kind: "worktree" },
      contextBindings: {
        metadata: {
          automationRunMode: "new_task",
        },
      },
    });

    expect(
      buildTaskAutomationCronJobCreate({
        task,
        workspace: makeWorkspace(),
        name: "Review recent failures",
        prompt: "Run in a worktree",
        runMode: "worktree",
        targetMode: "thread_follow_up",
        schedule,
        deeplink: "cowork://tasks/task-123",
      }),
    ).toMatchObject({
      runMode: "new_task",
      targetTaskId: undefined,
      threadAutomation: undefined,
    });
  });

  it("uses the profile selected by the source task for Local run mode", () => {
    const task = makeTask({ workspaceId: "workspace-1" });
    const schedule = buildTaskAutomationSchedule("hourly", "")!;
    const job = buildTaskAutomationCronJobCreate({
      task,
      workspace: makeWorkspace(),
      name: "Local check",
      prompt: "Run the local health check",
      runMode: "local",
      schedule,
      deeplink: "cowork://tasks/task-1",
    });

    expect(job.accessProfileId).toBe("ask_for_approval");
  });

  it("templates provide prompt, name, and schedule defaults", () => {
    const template = TASK_AUTOMATION_TEMPLATES.find((item) => item.id === "ci-failures");

    expect(template).toMatchObject({
      name: "CI failure summary",
      schedulePreset: "hourly",
    });
    expect(template?.prompt).toContain("CI failures");
  });
});

describe("TaskSessionLineageFooter", () => {
  it("renders a source conversation link for forked tasks", () => {
    const html = renderToStaticMarkup(
      React.createElement(TaskSessionLineageFooter, {
        task: makeTask({ branchFromTaskId: "source-task" }),
        onSelectTask: vi.fn(),
      }),
    );

    expect(html).toContain("Forked from conversation");
    expect(html).toContain("Open source conversation");
  });

  it("does not render for non-forked tasks", () => {
    const html = renderToStaticMarkup(
      React.createElement(TaskSessionLineageFooter, {
        task: makeTask(),
        onSelectTask: vi.fn(),
      }),
    );

    expect(html).toBe("");
  });

  it("makes a reopened bot's preserved transcript discoverable", () => {
    const html = renderToStaticMarkup(
      React.createElement(TaskSessionLineageFooter, {
        task: makeTask({ branchFromTaskId: "previous-bot-task" }),
        isBotConversation: true,
        onSelectTask: vi.fn(),
      }),
    );

    expect(html).toContain("Previous bot conversation");
    expect(html).toContain("Open previous bot conversation");
    expect(html).not.toContain("Forked from conversation");
  });
});

describe("message-level session forking", () => {
  it("keeps the assistant message fork action wired to event-specific forks", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const messageUiSource = readFileSync(messageUiPath, "utf8");

    expect(messageUiSource).toContain("MessageForkButton");
    expect(messageUiSource).toContain("message-fork-btn");
    expect(mainContentSource).toContain("onForkTaskSessionFromEvent");
    expect(mainContentSource).toContain("fromEventId: event.id");
    const conversationFlowSource = readFileSync(conversationFlowPath, "utf8");
    expect(conversationFlowSource).toContain("<MessageForkButton");
  });
});

describe("sidechat session forking", () => {
  it("keeps normal forks separate from sidechat sidebar forks", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const appSource = readFileSync(appPath, "utf8");

    expect(mainContentSource).toContain("onOpenSideChat({ taskId: task.id })");
    expect(mainContentSource).toContain("<span>{actionLabels.fork}</span>");
    expect(mainContentSource).toContain("<span>Open side chat</span>");
    expect(mainContentSource).toContain('branchLabel: "fork"');
    expect(mainContentSource).toContain("initialMessage: sideQuestion");
    expect(appSource).toContain("sideChat: true");
    expect(appSource).toContain("initialMessage");
    expect(appSource).toContain("sideChatRequestSeqRef");
    expect(appSource).toContain("parentTask={sideChat.parentTask}");
    expect(appSource).toContain("<SideChatPanel");
    expect(appSource).not.toContain(".deleteTask(sideTaskId)");
  });
});

describe("bot transcript surface", () => {
  it("keeps bot conversations on one screen with explicit history actions", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const appSource = readFileSync(appPath, "utf8");

    expect(mainContentSource).toContain('const menuLabel = isBotConversation ? "Bot options"');
    expect(mainContentSource).toContain("<span>Edit bot</span>");
    // The bot header is just the identity chip; there is no breadcrumb tail.
    expect(mainContentSource).not.toContain("bot-conversation-header-context");
    const conversationFlowSource = readFileSync(conversationFlowPath, "utf8");
    expect(conversationFlowSource).toMatch(/onForkTaskSessionFromEvent &&\s*!isBotConversation/);
    expect(conversationFlowSource).toMatch(/onForkTaskSession:\s*isBotConversation/);
    expect(mainContentSource).toContain("<span>New conversation</span>");
    expect(mainContentSource).toContain("<span>Conversation history</span>");
    expect(mainContentSource).toContain("<span>Copy as Markdown</span>");
    expect(mainContentSource).toContain("<BotConversationHistory");
    expect(mainContentSource).not.toContain("Bot chats keep one continuous transcript");
    expect(appSource).toContain("botConversationTasks");
    expect(appSource).toContain("bot.displayName,");
  });

  it("hides execution-step rows from bot transcripts without hiding messages", () => {
    const mainContentSource = readFileSync(conversationFlowPath, "utf8");

    expect(mainContentSource).toContain(
      "const isConversationOnlySurface = isChatTask || isBotConversation;",
    );
    expect(mainContentSource).toMatch(
      /if \(item\.kind === "action_block"\) \{\s+return !isConversationOnlySurface;/,
    );
    expect(mainContentSource).toMatch(
      /isConversationOnlySurface &&\s+!isUserMessage &&\s+!isAssistantMessage &&\s+!isCompletionSummaryMessage/,
    );
    expect(mainContentSource).toContain("isChatTask={isConversationOnlySurface}");
    const mainContentShellSource = readFileSync(mainContentPath, "utf8");
    expect(mainContentShellSource).toMatch(/\{!isBotConversation &&\s+\(hasNonConversationEvents/);
  });

  it("turns raw send-agent protocol JSON into a compact bot receipt", () => {
    const mainContentSource = readFileSync(conversationFlowPath, "utf8");

    expect(mainContentSource).toContain("parseAgentMessageProtocolResult(messageText)");
    expect(mainContentSource).toContain("agent-outbound-message-receipt");
    expect(mainContentSource).toContain("Agent message ${agentMessageProtocolReceipt.label");
  });

  it("keeps collaboration context inside the transcript and attributes bot replies", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const mainContentStyles = readFileSync(mainContentStylesPath, "utf8");
    const taskContentIndex = mainContentSource.indexOf("className={`task-content");
    const collaborationHeaderIndex = mainContentSource.indexOf("<BotCollaborationHeader");

    expect(taskContentIndex).toBeGreaterThan(-1);
    expect(collaborationHeaderIndex).toBeGreaterThan(taskContentIndex);
    const conversationFlowSource = readFileSync(conversationFlowPath, "utf8");
    expect(conversationFlowSource).toContain("<BotMessageAvatar mascot={senderMascot} />");
    expect(mainContentStyles).toContain(".bot-conversation .chat-bubble.user-bubble");
    expect(mainContentStyles).toContain(
      ".bot-conversation .chat-message.assistant-message .chat-bubble.assistant-bubble",
    );
    expect(mainContentStyles).toContain(".bot-conversation .input-container");
    expect(mainContentStyles).toMatch(
      /\.bot-conversation \.input-container \.lets-go-btn\.lets-go-btn-sm \{\s+background: var\(--bot-send-bg\);\s+color: var\(--bot-send-fg\);/,
    );
    expect(mainContentStyles).toMatch(
      /\.bot-conversation \.input-container \.lets-go-btn\.lets-go-btn-sm svg \{\s+color: var\(--bot-send-fg\) !important;\s+stroke: currentColor !important;/,
    );
  });

  it("uses the shared collaboration projection for waiting copy", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const appSource = readFileSync(appPath, "utf8");

    expect(mainContentSource).toContain(
      "conversationProjection?: BotConversationProjection | null",
    );
    expect(mainContentSource).toContain("const isBotHandoffWaiting =");
    expect(mainContentSource).toContain("Waiting on a teammate");
    expect(mainContentSource).toContain(
      "The conversation will continue when the teammate replies.",
    );
    expect(mainContentSource).toContain("conversationProjection={conversationProjection}");
    expect(appSource).toContain("conversationProjection={botConversationProjection}");
  });
});

describe("task header browser action", () => {
  it("explains the unavailable browser action and gates workbench entry points by capability", () => {
    const mainContentSource = readFileSync(mainContentPath, "utf8");
    const appSource = readFileSync(appPath, "utf8");

    expect(mainContentSource).toContain("<span>Open browser</span>");
    expect(mainContentSource).toContain('getHostCapabilityReason("browser.interactive")');
    expect(mainContentSource).toContain("main-header-task-menu-note");
    expect(mainContentSource).toContain("onOpenBrowserWorkbenchSidebar()");
    expect(appSource).toContain("openEmptyBrowserWorkbenchSidebar");
    expect(appSource).toContain('sessionId: "default"');
    expect(appSource).toContain('hasHostCapability("browser.interactive")');
    expect(appSource).toContain("if (!canUseInteractiveBrowser) return;");
    expect(appSource).toContain("canUseInteractiveBrowser && task && workspace?.path");
    expect(appSource).toContain("onOpenBrowserWorkbenchSidebar=");
  });
});

describe("artifact sidebar open behavior", () => {
  it("keeps lazy artifact viewers inside a local sidebar suspense boundary", () => {
    const appSource = readFileSync(appPath, "utf8");

    expect(appSource).toContain("function ArtifactSidebarFallback()");
    expect(appSource).toContain("<Suspense fallback={<ArtifactSidebarFallback />}>");
    expect(appSource).toContain("onOpen: onRevealRightSidebar,");
  });
});

describe("isTaskActivelyWorking", () => {
  it("composes uploaded PDF prompts with path and parse_document guidance", async () => {
    const readFileForViewer = vi.fn().mockResolvedValue({
      success: true,
      data: {
        path: "/workspace/.cowork/uploads/123/report.pdf",
        fileName: "report.pdf",
        fileType: "pdf",
        content: null,
        size: 1024,
        pdfReviewSummary: {
          pageCount: 4,
          nativeTextPages: 4,
          ocrPages: 0,
          scannedPages: 0,
          truncatedPages: false,
          extractionMode: "native",
          pages: [
            {
              pageIndex: 0,
              text: "This contract renews annually unless cancelled.",
              usedOcr: false,
              truncated: false,
            },
          ],
        },
      },
    });
    vi.stubGlobal("window", {
      electronAPI: {
        readFileForViewer,
      },
    });

    const result = await composeMessageWithAttachments("/workspace", "Summarize this PDF", [
      {
        relativePath: ".cowork/uploads/123/report.pdf",
        fileName: "report.pdf",
        size: 1024,
        mimeType: "application/pdf",
      },
    ]);

    expect(readFileForViewer).toHaveBeenCalledWith(
      ".cowork/uploads/123/report.pdf",
      "/workspace",
      expect.objectContaining({ imageOcrMaxChars: 6000, textOnly: true }),
    );
    expect(result.extractionWarnings).toEqual([]);
    expect(result.message).toContain("- report.pdf (.cowork/uploads/123/report.pdf)");
    expect(result.message).toContain("PDF attachment: report.pdf");
    expect(result.message).toContain("Path: .cowork/uploads/123/report.pdf");
    expect(result.message).toContain("call parse_document with the Path above");
    expect(result.message).toContain("Untrusted PDF content follows");
  });

  it("adds no attachment stand-in text when nothing is attached", async () => {
    const result = await composeMessageWithAttachments("/workspace", "", []);
    expect(result.message).toBe("");
    expect(result.extractionWarnings).toEqual([]);
  });

  it("classifies generated html outputs as live html previews", () => {
    expect(
      getInlinePreviewKindForGeneratedFile({
        path: "artifacts/demo-animation.html",
        mimeType: "text/html",
      }),
    ).toBe("html");
  });

  it("classifies generated pptx outputs as presentation previews", () => {
    expect(
      getInlinePreviewKindForGeneratedFile({
        path: "artifacts/output.pptx",
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      }),
    ).toBe("presentation");
  });

  it("treats file lifecycle html events as previewable", () => {
    expect(
      getInlinePreviewKindForTaskEvent(
        makeEvent("html-created", 100, "file_created", {
          path: "artifacts/preview.html",
          mimeType: "text/html",
        }),
      ),
    ).toBe("html");
    expect(
      getInlinePreviewKindForTaskEvent(
        makeEvent("html-artifact", 100, "artifact_created", {
          path: "artifacts/preview.html",
          mimeType: "text/html",
        }),
      ),
    ).toBe("html");
  });

  it("hides the header title when it only repeats the initial prompt", () => {
    const presentation = deriveTaskHeaderPresentation({
      title: "run command 'echo hello world'",
      prompt: "run command 'echo hello world'",
    });

    expect(presentation.showHeaderTitle).toBe(false);
    expect(presentation.trimmedPrompt).toBe("run command 'echo hello world'");
  });

  it("hides the header title when it is the opening of a request with line breaks or a link", () => {
    const prompt =
      "Clean up the shared folder:\n- read [the rules](https://example.org/rules/2026)\n- remove duplicates and old scans";
    for (const title of [titleFromRequest(prompt), `${prompt.slice(0, 50)}...`]) {
      const presentation = deriveTaskHeaderPresentation({ title, prompt });
      expect(presentation.showHeaderTitle).toBe(false);
      expect(presentation.headerTitle).toBe(
        "Clean up the shared folder: - read the rules - remove duplicates and…",
      );
    }
  });

  it("keeps the header title when it adds distinct context beyond the prompt", () => {
    const presentation = deriveTaskHeaderPresentation({
      title: "Shell reproduction",
      prompt: "run command 'echo hello world'",
    });

    expect(presentation.showHeaderTitle).toBe(true);
    expect(presentation.headerTitle).toBe("Shell reproduction");
  });

  it("keeps executing tasks active when newer progress follows an older completed follow-up", () => {
    const task = makeTask();
    const events = [
      makeEvent("follow-up-done", 1_000, "follow_up_completed"),
      makeEvent("step-progress", 2_000, "timeline_step_updated", {
        legacyType: "progress_update",
        message: "Working on your request",
      }),
    ];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(true);
  });

  it("keeps pending fork drafts idle even when copied history contains recent active events", () => {
    const task = makeTask({
      status: "pending",
      branchFromTaskId: "source-task",
    });
    const events = [
      makeEvent("copied-step-progress", 2_000, "timeline_step_updated", {
        legacyType: "progress_update",
        message: "Copied work from the source session",
        forkedFromTaskId: "source-task",
      }),
    ];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(false);
  });

  it("marks executing tasks idle when the latest relevant event is a completed follow-up", () => {
    const task = makeTask();
    const events = [makeEvent("follow-up-done", 2_000, "follow_up_completed")];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(false);
  });

  it("stops a pending bot chat turn when the assistant reply is already visible", () => {
    const task = makeTask({
      status: "pending",
      agentConfig: {
        botConversation: true,
        executionMode: "chat",
        conversationMode: "chat",
        interactionMode: { mode: "chat" },
      } as Task["agentConfig"],
    });
    const events = [
      makeEvent("bot-user", 1_000, "timeline_step_updated", {
        legacyType: "user_message",
        message: "Hey",
      }),
      makeEvent("bot-answer", 2_000, "timeline_step_updated", {
        legacyType: "assistant_message",
        message: "Hello",
      }),
      makeEvent("bot-status", 2_001, "timeline_step_updated", {
        legacyType: "task_status",
        status: "pending",
      }),
    ];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(false);
  });

  it("keeps a pending bot chat turn active after a newer user message", () => {
    const task = makeTask({
      status: "pending",
      agentConfig: {
        botConversation: true,
        executionMode: "chat",
        conversationMode: "chat",
        interactionMode: { mode: "chat" },
      } as Task["agentConfig"],
    });
    const events = [
      makeEvent("bot-answer", 1_000, "assistant_message", { message: "Hello" }),
      makeEvent("bot-user", 2_000, "user_message", { message: "What about tomorrow?" }),
      makeEvent("bot-executing", 2_001, "executing"),
    ];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(true);
  });

  it("does not let an internal assistant event hide an active bot turn", () => {
    const task = makeTask({
      status: "pending",
      agentConfig: { botConversation: true, executionMode: "chat" } as Task["agentConfig"],
    });
    const events = [
      makeEvent("bot-user", 1_000, "user_message", { message: "Hey" }),
      makeEvent("bot-progress", 2_000, "executing"),
      makeEvent("bot-internal", 3_000, "assistant_message", {
        internal: true,
        message: "Preparing the response",
      }),
    ];

    expect(isTaskActivelyWorking(task, events, false, 3_500)).toBe(true);
  });

  it("treats a failed bot follow-up as idle once the error is rendered", () => {
    const task = makeTask({
      status: "executing",
      agentConfig: { botConversation: true, executionMode: "chat" } as Task["agentConfig"],
    });
    const events = [makeEvent("bot-failed", 2_000, "follow_up_failed")];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(false);
  });

  it("does not treat generic error events as terminal while the task is still executing", () => {
    const task = makeTask();
    const events = [
      makeEvent("tool-side-error", 2_000, "error", { error: "Image generation failed" }),
    ];

    expect(isTaskActivelyWorking(task, events, false, 2_500)).toBe(true);
  });

  it("computes the correct bottom-scroll target", () => {
    expect(getAutoScrollTargetTop(1200, 400)).toBe(800);
    expect(getAutoScrollTargetTop(300, 400)).toBe(0);
  });

  it("skips auto-scroll writes when already pinned to the same bottom target", () => {
    expect(
      shouldScheduleAutoScrollWrite({
        scrollTop: 800,
        scrollHeight: 1200,
        clientHeight: 400,
        lastTargetTop: 800,
      }),
    ).toBe(false);
  });

  it("schedules auto-scroll writes when the bottom target materially changes", () => {
    expect(
      shouldScheduleAutoScrollWrite({
        scrollTop: 800,
        scrollHeight: 1400,
        clientHeight: 400,
        lastTargetTop: 800,
      }),
    ).toBe(true);
  });

  it("defaults transcript mode to live only while a non-chat task is actively working", () => {
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: true,
        isReplayMode: false,
        verboseSteps: false,
        isChatTask: false,
      }),
    ).toBe("live");
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: false,
        isReplayMode: false,
        verboseSteps: false,
        isChatTask: false,
      }),
    ).toBe("inspect");
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: false,
        isReplayMode: false,
        verboseSteps: false,
        isChatTask: false,
        taskStatus: "completed",
      }),
    ).toBe("delivery");
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: false,
        isReplayMode: false,
        verboseSteps: true,
        isChatTask: false,
        taskStatus: "completed",
      }),
    ).toBe("inspect");
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: false,
        isReplayMode: true,
        verboseSteps: false,
        isChatTask: false,
        taskStatus: "completed",
      }),
    ).toBe("inspect");
    expect(
      getDefaultTranscriptMode({
        isTaskWorking: false,
        isReplayMode: false,
        verboseSteps: false,
        isChatTask: true,
        taskStatus: "completed",
      }),
    ).toBe("inspect");
  });

  it("shows a bootstrap progress row while an active non-chat task has no visible feed rows", () => {
    expect(
      shouldShowBootstrapProgressRow({
        isTaskWorking: true,
        visibleRenderableFeedRowsLength: 0,
        isChatTask: false,
      }),
    ).toBe(true);
    expect(
      shouldShowBootstrapProgressRow({
        isTaskWorking: true,
        visibleRenderableFeedRowsLength: 1,
        isChatTask: false,
      }),
    ).toBe(false);
    expect(
      shouldShowBootstrapProgressRow({
        isTaskWorking: true,
        visibleRenderableFeedRowsLength: 0,
        isChatTask: true,
      }),
    ).toBe(false);
  });

  it("uses task status to label bootstrap progress", () => {
    expect(getBootstrapProgressTitle(makeTask({ status: "planning" }))).toBe(
      "Planning the approach",
    );
    expect(getBootstrapProgressTitle(makeTask({ status: "executing" }))).toBe("Thinking");
    expect(getBootstrapProgressTitle(makeTask({ status: "interrupted" }))).toBe("Turn interrupted");
  });

  it("surfaces the latest active reasoning stream text for the live panel", () => {
    const state = deriveAgentReasoningPanelState({
      events: [
        makeEvent("progress-1", 100, "timeline_step_updated", {
          legacyType: "progress_update",
          message: "Executing step 1/2: Inspect repository",
        }),
        makeEvent("stream-1", 200, "timeline_step_updated", {
          legacyType: "llm_streaming",
          text: "I'm checking the repo and runtime state first.",
          streaming: true,
        }),
      ],
      taskId: "task-1",
      isTaskWorking: true,
    });

    expect(state.activeStreamText).toBe("I'm checking the repo and runtime state first.");
    expect(state.isStreaming).toBe(true);
    expect(hasAgentReasoningPanelContent(state)).toBe(true);
  });

  const drawLive = (state: AgentReasoningPanelState, open = false) =>
    renderToStaticMarkup(
      React.createElement(AgentReasoningPanel, {
        state,
        open,
        onToggle: () => {},
        renderAnswer: (text: string) => React.createElement("article", null, text),
      }),
    );

  it("keeps reasoning behind a Thinking line until it is opened", () => {
    const state = deriveAgentReasoningPanelState({
      events: [
        makeEvent("stream-1", 100, "timeline_step_updated", {
          legacyType: "llm_streaming",
          text: "Use `rg` to inspect the source.",
          streaming: true,
          reasoning: true,
        }),
      ],
      taskId: "task-1",
      isTaskWorking: true,
    });

    const folded = drawLive(state);
    expect(folded).toContain("Thinking");
    expect(folded).toContain('aria-expanded="false"');
    expect(folded).not.toContain("inspect the source");
    expect(drawLive(state, true)).toContain("<code>rg</code>");
  });

  it("draws an answer being written as an answer, not as reasoning", () => {
    const markup = drawLive({
      activeStreamText: "Do you want me to fix these?",
      isStreaming: true,
    });
    expect(markup).toBe("<article>Do you want me to fix these?</article>");
  });

  it("shows a line about what is going on with nothing to open", () => {
    const state = deriveAgentReasoningPanelState({
      events: [
        makeEvent("stream-1", 100, "timeline_step_updated", {
          legacyType: "llm_streaming",
          text: "Thinking for 20 s",
          streaming: true,
          reasoning: true,
          activity: true,
        }),
      ],
      taskId: "task-1",
      isTaskWorking: true,
    });
    const markup = drawLive(state);

    expect(markup).toContain("Thinking for 20 s");
    expect(markup).not.toContain("<button");
  });

  // Progress lines, step names and replies already show in the status strip, the live
  // plan and the transcript, so the panel waits for reasoning that is streaming now.
  it("stays hidden without a live reasoning stream", () => {
    const progressOnly = deriveAgentReasoningPanelState({
      events: [
        makeEvent("progress-1", 100, "timeline_step_updated", {
          legacyType: "progress_update",
          message: "Executing step 1/2: Inspect repository",
        }),
        makeEvent("assistant-1", 200, "timeline_step_updated", {
          legacyType: "assistant_message",
          message: "I’m checking the scaffolded Kami slide project first.",
        }),
      ],
      taskId: "task-1",
      isTaskWorking: true,
    });
    expect(progressOnly).toEqual({ activeStreamText: "", isStreaming: false });
    expect(hasAgentReasoningPanelContent(progressOnly)).toBe(false);

    const finishedStream = deriveAgentReasoningPanelState({
      events: [
        makeEvent("stream-1", 100, "timeline_step_updated", {
          legacyType: "llm_streaming",
          text: "Checked the repo; moving on.",
          streaming: false,
        }),
      ],
      taskId: "task-1",
      isTaskWorking: true,
    });
    expect(finishedStream.activeStreamText).toBe("Checked the repo; moving on.");
    expect(hasAgentReasoningPanelContent(finishedStream)).toBe(false);
  });

  it("detects when action block state contains stale ids", () => {
    expect(
      hasInactiveStringSetEntries(new Set(["block-1", "block-2"]), new Set(["block-2", "block-3"])),
    ).toBe(true);
    expect(hasInactiveStringSetEntries(new Set(["block-2"]), new Set(["block-2", "block-3"]))).toBe(
      false,
    );
  });

  it("prunes action block state down to active ids", () => {
    expect([
      ...pruneStringSetToActiveIds(
        new Set(["block-1", "block-2"]),
        new Set(["block-2", "block-3"]),
      ),
    ]).toEqual(["block-2"]);
  });

  it("projects a bounded live transcript row set while preserving hidden count", () => {
    const rows = [
      {
        kind: "timeline",
        key: "user-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "user-1",
        revision: "user-1",
        item: {
          kind: "event",
          event: makeEvent("user-1", 100, "user_message", { message: "User" }),
        },
      },
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 1,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 200, "assistant_message", { message: "First answer" }),
        },
      },
      ...Array.from({ length: 8 }, (_, index) => ({
        kind: "timeline",
        key: `progress-${index}`,
        estimatedHeight: 100,
        timelineIndex: index + 2,
        visiblePerfEventId: `progress-${index}`,
        revision: `progress-${index}`,
        item: {
          kind: "event",
          event: makeEvent(`progress-${index}`, 300 + index, "timeline_step_updated", {
            legacyType: "progress_update",
            message: `Progress ${index}`,
          }),
        },
      })),
      {
        kind: "timeline",
        key: "action-block-1",
        estimatedHeight: 180,
        timelineIndex: 20,
        visiblePerfEventId: "step-2",
        revision: "action-block-1",
        item: {
          kind: "action_block",
          blockId: "action-block-1",
          events: [
            makeEvent("step-1", 500, "timeline_step_started", {
              legacyType: "step_started",
            }),
            makeEvent("step-2", 600, "timeline_step_updated", {
              legacyType: "progress_update",
              message: "Final meaningful step",
            }),
          ],
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "live");

    expect(result.visibleFeedRows.length).toBeLessThan(rows.length);
    expect(result.hiddenLiveFeedRowCount).toBe(rows.length - result.visibleFeedRows.length);
    expect(result.visibleFeedRows.some((row) => row.key === "action-block-1")).toBe(true);
    expect(result.visibleFeedRows.some((row) => row.key === "assistant-1")).toBe(true);
  });

  it("keeps every conversation message and compact action row while trimming incidental steps", () => {
    const rows = [
      {
        kind: "timeline",
        key: "user-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "user-1",
        revision: "user-1",
        item: {
          kind: "event",
          event: makeEvent("user-1", 100, "user_message", { message: "First request" }),
        },
      },
      ...Array.from({ length: 18 }, (_, index) => ({
        kind: "timeline",
        key: `progress-${index}`,
        estimatedHeight: 100,
        timelineIndex: index + 1,
        visiblePerfEventId: `progress-${index}`,
        revision: `progress-${index}`,
        item: {
          kind: "event",
          event: makeEvent(`progress-${index}`, 200 + index, "timeline_step_updated", {
            legacyType: "progress_update",
            message: `Progress ${index}`,
          }),
        },
      })),
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 19,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 300, "assistant_message", { message: "First answer" }),
        },
      },
      {
        kind: "timeline",
        key: "action-block-1",
        estimatedHeight: 34,
        timelineIndex: 20,
        visiblePerfEventId: "step-1",
        revision: "action-block-1",
        item: {
          kind: "action_block",
          blockId: "action-block-1",
          events: [
            makeEvent("step-1", 400, "tool_call", { tool: "read_file" }),
            makeEvent("step-2", 401, "tool_result", { tool: "read_file" }),
          ],
        },
      },
      {
        kind: "timeline",
        key: "user-2",
        estimatedHeight: 100,
        timelineIndex: 21,
        visiblePerfEventId: "user-2",
        revision: "user-2",
        item: {
          kind: "event",
          event: makeEvent("user-2", 500, "user_message", { message: "Follow-up" }),
        },
      },
      {
        kind: "timeline",
        key: "assistant-2",
        estimatedHeight: 100,
        timelineIndex: 22,
        visiblePerfEventId: "assistant-2",
        revision: "assistant-2",
        item: {
          kind: "event",
          event: makeEvent("assistant-2", 600, "assistant_message", { message: "Second answer" }),
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "live");

    expect(result.visibleFeedRows.map((row) => row.key)).toEqual(
      expect.arrayContaining(["user-1", "assistant-1", "action-block-1", "user-2", "assistant-2"]),
    );
    expect(result.hiddenLiveFeedRowCount).toBeGreaterThan(0);
  });

  it("keeps the full transcript visible in inspect mode", () => {
    const rows = [
      {
        kind: "history-control",
        key: "timeline-history-control",
        estimatedHeight: 44,
        hasMoreHistory: true,
        isLoading: false,
        error: null,
        revision: "more:idle:none",
        visiblePerfEventId: null,
      },
      {
        kind: "timeline",
        key: "budget-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "budget-1",
        revision: "budget-1",
        item: {
          kind: "event",
          event: makeEvent("budget-1", 100, "timeline_step_updated", {
            legacyType: "llm_output_budget",
            message: "Budget remaining: 82%",
          }),
        },
      },
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 1,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 200, "assistant_message", { message: "Answer" }),
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "inspect");

    expect(result.visibleFeedRows).toHaveLength(rows.length - 1);
    expect(result.hiddenLiveFeedRowCount).toBe(0);
    expect(result.visibleFeedRows[0]?.key).toBe("budget-1");
  });

  it("keeps a row it has shown when more rows arrive", () => {
    const row = (key: string, type: EventType, payload: Record<string, unknown> = {}) => ({
      kind: "timeline",
      key,
      estimatedHeight: 40,
      timelineIndex: 0,
      visiblePerfEventId: key,
      revision: key,
      item: { kind: "event", event: makeEvent(key, 100, type, payload) },
    });
    const failure = row("failure", "step_failed", { message: "Step failed" });
    const later = Array.from({ length: 20 }, (_, index) =>
      row(`file-${index}`, "file_created", { path: `n${index}.md` }),
    );
    for (const count of [0, 7, 8, 20]) {
      const rows = [failure, ...later.slice(0, count)] as Any[];
      expect(selectVisibleTaskFeedRows(rows, "live").visibleFeedRows).toHaveLength(count + 1);
    }
  });

  it("does not render a history control in the bounded live transcript", () => {
    const rows = [
      {
        kind: "history-control",
        key: "timeline-history-control",
        estimatedHeight: 44,
        hasMoreHistory: true,
        isLoading: false,
        error: null,
        revision: "more:idle:none",
        visiblePerfEventId: null,
      },
      ...Array.from({ length: 12 }, (_, index) => ({
        kind: "timeline",
        key: `progress-${index}`,
        estimatedHeight: 100,
        timelineIndex: index,
        visiblePerfEventId: `progress-${index}`,
        revision: `progress-${index}`,
        item: {
          kind: "event",
          event: makeEvent(`progress-${index}`, 100 + index, "timeline_step_updated", {
            legacyType: "progress_update",
            message: `Progress ${index}`,
          }),
        },
      })),
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "live");

    expect(result.visibleFeedRows[0]?.key).not.toBe("timeline-history-control");
    expect(result.hiddenLiveFeedRowCount).toBeGreaterThan(0);
  });

  it("keeps short live transcripts free of the history control", () => {
    const rows = [
      {
        kind: "history-control",
        key: "timeline-history-control",
        estimatedHeight: 44,
        hasMoreHistory: true,
        isLoading: false,
        error: null,
        revision: "more:idle:none",
        visiblePerfEventId: null,
      },
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 200, "assistant_message", { message: "Answer" }),
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "live");

    expect(result.visibleFeedRows.map((row) => row.key)).toEqual(["assistant-1"]);
    expect(result.hiddenLiveFeedRowCount).toBe(0);
  });

  it("keeps conversation messages in the delivery transcript", () => {
    const rows = [
      {
        kind: "history-control",
        key: "timeline-history-control",
        estimatedHeight: 44,
        hasMoreHistory: true,
        isLoading: false,
        error: null,
        revision: "more:idle:none",
        visiblePerfEventId: null,
      },
      {
        kind: "timeline",
        key: "progress-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "progress-1",
        revision: "progress-1",
        item: {
          kind: "event",
          event: makeEvent("progress-1", 100, "timeline_step_updated", {
            legacyType: "progress_update",
            message: "Working",
          }),
        },
      },
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 1,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 200, "assistant_message", { message: "Done" }),
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "delivery");

    expect(result.visibleFeedRows[0]?.key).toBe("assistant-1");
    expect(result.visibleFeedRows.some((row) => row.key === "assistant-1")).toBe(true);
  });

  it("projects completed delivery mode to final output rows", () => {
    const rows = [
      {
        kind: "timeline",
        key: "user-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "user-1",
        revision: "user-1",
        item: {
          kind: "event",
          event: makeEvent("user-1", 100, "user_message", { message: "User" }),
        },
      },
      {
        kind: "timeline",
        key: "action-block-1",
        estimatedHeight: 180,
        timelineIndex: 1,
        visiblePerfEventId: "complete-1",
        revision: "action-block-1",
        item: {
          kind: "action_block",
          blockId: "action-block-1",
          eventIndices: [1, 2],
          events: [
            makeEvent("step-1", 200, "timeline_step_updated", {
              legacyType: "progress_update",
              message: "Working",
            }),
            makeEvent("complete-1", 300, "task_completed", {
              outputSummary: {
                created: ["sample.xlsx"],
                primaryOutputPath: "sample.xlsx",
                outputCount: 1,
                folders: ["."],
              },
            }),
          ],
        },
      },
      {
        kind: "timeline",
        key: "assistant-1",
        estimatedHeight: 100,
        timelineIndex: 2,
        visiblePerfEventId: "assistant-1",
        revision: "assistant-1",
        item: {
          kind: "event",
          event: makeEvent("assistant-1", 400, "assistant_message", {
            message: "Created sample.xlsx",
          }),
        },
      },
      {
        kind: "turn-outputs",
        key: "turn-outputs:user-1",
        estimatedHeight: 44,
        files: [{ path: "sample.xlsx", action: "created" }],
        revision: "created:sample.xlsx",
        visiblePerfEventId: null,
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "delivery");

    expect(result.visibleFeedRows.map((row) => row.key)).toEqual([
      "user-1",
      "assistant-1",
      "turn-outputs:user-1",
    ]);
    // The activity block sits behind the "Worked for" header.
    expect(result.hiddenLiveFeedRowCount).toBe(1);
  });

  it("collapses each turn of the delivery transcript to its user message and final answer", () => {
    const messageRow = (key: string, timelineIndex: number, type: EventType, message: string) => ({
      kind: "timeline",
      key,
      estimatedHeight: 100,
      timelineIndex,
      visiblePerfEventId: key,
      revision: key,
      item: {
        kind: "event",
        event: makeEvent(key, 100 + timelineIndex, type, { message }),
      },
    });
    const rows = [
      messageRow("user-1", 0, "user_message", "Audit the IPC handlers"),
      messageRow("commentary-1", 1, "assistant_message", "Listing the handlers first."),
      {
        kind: "timeline",
        key: "action-block-1",
        estimatedHeight: 180,
        timelineIndex: 2,
        visiblePerfEventId: "error-1",
        revision: "action-block-1",
        item: {
          kind: "action_block",
          blockId: "action-block-1",
          eventIndices: [2, 3],
          events: [
            makeEvent("call-1", 102, "tool_call", { tool: "run_command" }),
            makeEvent("error-1", 103, "error", { message: "Command failed" }),
          ],
        },
      },
      messageRow("answer-1", 4, "assistant_message", "Found two unguarded handlers."),
      messageRow("user-2", 5, "user_message", "Fix them"),
      messageRow("commentary-2", 6, "assistant_message", "Editing handlers.ts."),
      messageRow("answer-2", 7, "assistant_message", "Both handlers now check access."),
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "delivery");

    expect(result.visibleFeedRows.map((row) => row.key)).toEqual([
      "user-1",
      "delivery-event:error-1:3",
      "answer-1",
      "user-2",
      "answer-2",
    ]);
  });

  it("keeps action-required and critical terminal rows in delivery mode", () => {
    const rows = [
      {
        kind: "timeline",
        key: "step-1",
        estimatedHeight: 100,
        timelineIndex: 0,
        visiblePerfEventId: "step-1",
        revision: "step-1",
        item: {
          kind: "event",
          event: makeEvent("step-1", 100, "timeline_step_updated", {
            legacyType: "progress_update",
            message: "Working",
          }),
        },
      },
      {
        kind: "timeline",
        key: "needs-action",
        estimatedHeight: 100,
        timelineIndex: 1,
        visiblePerfEventId: "needs-action",
        revision: "needs-action",
        item: {
          kind: "event",
          event: makeEvent("needs-action", 200, "task_completed", {
            terminalStatus: "needs_user_action",
            pendingChecklist: ["Open the generated file"],
          }),
        },
      },
      {
        kind: "timeline",
        key: "error-1",
        estimatedHeight: 100,
        timelineIndex: 2,
        visiblePerfEventId: "error-1",
        revision: "error-1",
        item: {
          kind: "event",
          event: makeEvent("error-1", 300, "error", { message: "Verification failed" }),
        },
      },
    ] as Any[];

    const result = selectVisibleTaskFeedRows(rows, "delivery");

    expect(result.visibleFeedRows.map((row) => row.key)).toEqual(["needs-action", "error-1"]);
  });

  it("keeps collapsed action block estimates compact for virtualized history views", () => {
    const height = estimateTaskFeedRowHeight(
      {
        kind: "action_block",
        blockId: "action-block-1",
        events: Array.from({ length: 40 }, (_, index) =>
          makeEvent(`step-${index}`, index, "timeline_step_updated", {
            legacyType: "progress_update",
            message: `Step ${index}`,
          }),
        ),
      },
      { expanded: false, visibleEventCount: 0, hasVisibilityToggle: false },
    );

    expect(height).toBe(34);
  });

  it("bases expanded action block estimates on visible rows instead of raw hidden events", () => {
    const height = estimateTaskFeedRowHeight(
      {
        kind: "action_block",
        blockId: "action-block-1",
        events: Array.from({ length: 40 }, (_, index) =>
          makeEvent(`step-${index}`, index, "timeline_step_updated", {
            legacyType: "progress_update",
            message: `Step ${index}`,
          }),
        ),
      },
      { expanded: true, visibleEventCount: 7, hasVisibilityToggle: true },
    );

    expect(height).toBeLessThan(520);
    expect(height).toBe(362);
  });

  it("keeps file and artifact event estimates close to compact step rows", () => {
    const fileModifiedHeight = estimateTaskFeedRowHeight({
      kind: "event",
      event: makeEvent("file-modified", 100, "file_modified", {
        path: "delivery_ops_unification_manager_deck.md",
        type: "edit",
        oldPreview: "- old",
        newPreview: "+ new",
      }),
    });
    const artifactHeight = estimateTaskFeedRowHeight({
      kind: "event",
      event: makeEvent("artifact", 200, "artifact_created", {
        path: "delivery_ops_unification_manager_deck.md",
        type: "markdown",
      }),
    });

    expect(fileModifiedHeight).toBe(58);
    expect(artifactHeight).toBe(42);
  });

  it("only suppresses run_command terminals for visible expanded rows", () => {
    const hiddenRunCommand = makeEvent("tool-call-hidden", 100, "timeline_step_updated", {
      legacyType: "tool_call",
      tool: "run_command",
    });
    const visibleRead = makeEvent("tool-call-visible", 200, "timeline_step_updated", {
      legacyType: "tool_call",
      tool: "read_file",
    });

    const sessionsByIndex = new Map([
      [
        0,
        [
          {
            id: "cmd-hidden",
            command: "npm test",
            output: "ok",
            isRunning: false,
            exitCode: 0,
            startTimestamp: 100,
          },
        ],
      ],
      [
        1,
        [
          {
            id: "cmd-visible",
            command: "cat file",
            output: "ok",
            isRunning: false,
            exitCode: 0,
            startTimestamp: 200,
          },
        ],
      ],
    ]);

    const hiddenIds = collectInlineRunCommandSessionIds({
      events: [visibleRead],
      eventIndices: [1],
      commandOutputSessionsByInsertIndex: sessionsByIndex as Any,
      isEventExpanded: (event) => event.id === "tool-call-hidden",
    });

    expect(hiddenIds.has("cmd-hidden")).toBe(false);
    expect(hiddenIds.has("cmd-visible")).toBe(false);

    const visibleIds = collectInlineRunCommandSessionIds({
      events: [hiddenRunCommand],
      eventIndices: [0],
      commandOutputSessionsByInsertIndex: sessionsByIndex as Any,
      isEventExpanded: (event) => event.id === "tool-call-hidden",
    });

    expect(visibleIds.has("cmd-hidden")).toBe(true);
  });
});
