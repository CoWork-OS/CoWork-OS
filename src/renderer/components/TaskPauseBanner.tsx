import { ModalDialog } from "./ModalDialog";
import { NoticeActions, NoticeMessage } from "./TaskNotice/TaskNotice";
import { useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import { remarkGfm } from "../utils/remark-gfm";

import { AWAITING_EVENT_REASON } from "../../shared/run-outcome";
import { fixUnclosedBold } from "../utils/markdown-inline-lists";
import { remarkOrdinalSentences } from "../utils/remark-ordinal-sentences";
import { buildPauseBannerPreview } from "../utils/pause-banner-summary";

const messageMarkdownPlugins = [remarkGfm, remarkOrdinalSentences];

type TaskPauseBannerProps = {
  message?: string | null;
  /** The conversation already displays this exact text directly above the composer. */
  messageInConversation?: boolean;
  reasonCode?: string | null;
  /** What a task that goes on by itself waits for, such as a GPU job. */
  waitingFor?: string;
  markdownComponents?: Any;
  onStopTask?: (() => void) | undefined;
  /** Offered when the app closed before the turn saved anything (crashed_before_progress). */
  onResumeTask?: (() => void | Promise<void>) | undefined;
  onOpenAccessProfilePicker?: (() => void | Promise<void>) | undefined;
  onContinueWithoutCommands?: (() => void | Promise<void>) | undefined;
};

const LOW_SIGNAL_REASON_CODES = new Set([
  "required_decision",
  "required_decision_followup",
  "input_request",
  "skill_parameters",
  "user_action_required_failure",
  "user_action_required_tool",
  "user_action_required_disabled",
  "shell_permission_required",
  "shell_permission_still_disabled",
  "missing_required_workspace_artifact",
]);

const REQUIRED_DECISION_REASON_CODES = new Set(["required_decision", "required_decision_followup"]);

function isLowSignalPauseMessage(message: string, reasonCode?: string | null): boolean {
  const lower = message.trim().toLowerCase();
  if (!lower) return true;
  if (reasonCode && lower === reasonCode.trim().toLowerCase()) return true;
  return LOW_SIGNAL_REASON_CODES.has(lower) || lower === "paused - awaiting user input";
}

function hasConcreteDecisionRequest(message: string): boolean {
  const lower = message.trim().toLowerCase();
  if (!lower) return false;
  if (/[?]/u.test(lower)) return true;
  return (
    /\b(?:reply|respond)\s+with\b/i.test(lower) ||
    /\bneed\s+your\s+(?:input|approval|confirmation|decision|choice|answer)\b/i.test(lower) ||
    /\b(?:choose|pick|select|confirm|specify|provide|clarify)\b/i.test(lower) ||
    /\b(?:tell me|let me know)\b/i.test(lower) ||
    /\b(?:should i|do you want|would you like|which option|which path|which file|which approach)\b/i.test(
      lower,
    ) ||
    /\b(?:before i can|cannot continue|can't continue|unable to continue)\b/i.test(lower)
  );
}

function getPauseBannerCopy(
  reasonCode?: string | null,
  displayMessage: string = "",
  waitingFor: string = "",
): { title: string; instruction: string } {
  if (
    reasonCode === "shell_permission_required" ||
    reasonCode === "shell_permission_still_disabled"
  ) {
    return {
      title: "This task needs command tools to continue.",
      instruction:
        "Choose an access profile that permits command tools, or continue without commands using a limited path.",
    };
  }
  if (reasonCode === AWAITING_EVENT_REASON) {
    return {
      title: waitingFor ? `Waiting · ${waitingFor}` : "Waiting",
      instruction:
        "This task goes on by itself. You can close it, reply with a new instruction, or stop it here.",
    };
  }
  if (reasonCode === "crashed_before_progress") {
    return {
      title: "Task paused.",
      instruction: "Resume runs your request again from the start, or stop this task here.",
    };
  }
  if (reasonCode === "skill_parameters") {
    return {
      title: "Skill needs one more detail.",
      instruction: "Reply below with the requested value, or stop this task here.",
    };
  }
  if (reasonCode === "missing_required_workspace_artifact") {
    return {
      title: "A required file is missing.",
      instruction: "Attach the missing file or tell me where to find it, or stop this task here.",
    };
  }
  if (reasonCode === "user_action_required_failure" || reasonCode === "user_action_required_tool") {
    return {
      title: "I need your decision to continue.",
      instruction: "Reply with what you want me to do next, or stop this task here.",
    };
  }
  if (reasonCode && REQUIRED_DECISION_REASON_CODES.has(reasonCode)) {
    if (displayMessage && !hasConcreteDecisionRequest(displayMessage)) {
      return {
        title: "Paused after an update.",
        instruction:
          "I don't see a specific decision request here. Reply with changes to guide the task, or type continue to let it proceed.",
      };
    }
    return {
      title: "Decision needed to continue.",
      instruction: "Reply with your choice or answer, or stop this task here.",
    };
  }
  return {
    title: "Task paused.",
    instruction: "Reply to continue or give a new instruction.",
  };
}

function buildInlineMarkdownComponents(markdownComponents?: Any): Any {
  return {
    ...markdownComponents,
    p: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h1: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h2: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h3: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h4: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h5: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    h6: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    ul: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    ol: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
    li: ({ children, ...props }: Any) => <span {...props}>{children}</span>,
  };
}

export function TaskPauseBannerDetailsContent({
  message,
  markdownComponents,
}: {
  message: string;
  markdownComponents?: Any;
}) {
  return (
    <div className="task-pause-details-text markdown-content">
      <ReactMarkdown remarkPlugins={messageMarkdownPlugins} components={markdownComponents}>
        {message}
      </ReactMarkdown>
    </div>
  );
}

/** What a paused task needs. Goes inside a notice card. */
export function TaskPauseBanner({
  message,
  messageInConversation,
  reasonCode,
  waitingFor,
  markdownComponents,
  onStopTask,
  onResumeTask,
  onOpenAccessProfilePicker,
  onContinueWithoutCommands,
}: TaskPauseBannerProps) {
  const [showDetails, setShowDetails] = useState(false);
  const [pendingAction, setPendingAction] = useState<
    "switch_access_profile" | "continue_without_commands" | "resume" | null
  >(null);
  const detailsTitleId = useId();
  const normalizedMessage = typeof message === "string" ? message.trim() : "";
  const displayMessage = isLowSignalPauseMessage(normalizedMessage, reasonCode)
    ? ""
    : normalizedMessage;
  const preview = useMemo(() => buildPauseBannerPreview(displayMessage), [displayMessage]);
  const inlineMarkdownComponents = useMemo(
    () => buildInlineMarkdownComponents(markdownComponents),
    [markdownComponents],
  );
  const copy = getPauseBannerCopy(reasonCode, displayMessage, waitingFor);
  const waitingForShellPermission =
    reasonCode === "shell_permission_required" || reasonCode === "shell_permission_still_disabled";
  const canResume = reasonCode === "crashed_before_progress" && Boolean(onResumeTask);

  useEffect(() => {
    setShowDetails(false);
  }, [displayMessage]);

  useEffect(() => {
    setPendingAction(null);
  }, [reasonCode, displayMessage]);

  const runBannerAction = async (
    action: "switch_access_profile" | "continue_without_commands" | "resume",
    handler?: (() => void | Promise<void>) | undefined,
  ) => {
    if (!handler || pendingAction) return;
    setPendingAction(action);
    try {
      await handler();
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <>
      <NoticeMessage
        className="task-status-banner-paused"
        title={copy.title}
        detail={
          <>
            {displayMessage && !messageInConversation && (
              <div>
                <ReactMarkdown
                  remarkPlugins={messageMarkdownPlugins}
                  components={inlineMarkdownComponents}
                >
                  {fixUnclosedBold(preview.summary)}
                </ReactMarkdown>
              </div>
            )}
            <div>{copy.instruction}</div>
          </>
        }
      >
        {(waitingForShellPermission || canResume || preview.showDetails || onStopTask) && (
          <NoticeActions>
            {canResume && (
              <button
                type="button"
                className="notice-btn primary"
                onClick={() => void runBannerAction("resume", onResumeTask)}
                disabled={pendingAction !== null}
              >
                {pendingAction === "resume" ? "Resuming..." : "Resume"}
              </button>
            )}
            {waitingForShellPermission && onOpenAccessProfilePicker && (
              <button
                type="button"
                className="notice-btn primary"
                onClick={() =>
                  void runBannerAction("switch_access_profile", onOpenAccessProfilePicker)
                }
                disabled={pendingAction !== null}
              >
                {pendingAction === "switch_access_profile"
                  ? "Opening access profiles..."
                  : "Switch access profile"}
              </button>
            )}
            {waitingForShellPermission && onContinueWithoutCommands && (
              <button
                type="button"
                className="notice-btn"
                onClick={() =>
                  void runBannerAction("continue_without_commands", onContinueWithoutCommands)
                }
                disabled={pendingAction !== null}
              >
                {pendingAction === "continue_without_commands"
                  ? "Continuing..."
                  : "Continue without commands"}
              </button>
            )}
            {preview.showDetails && (
              <button
                type="button"
                className="notice-btn"
                onClick={() => setShowDetails(true)}
                disabled={pendingAction !== null}
              >
                Show full message
              </button>
            )}
            {onStopTask && (
              <button
                type="button"
                className="notice-btn"
                onClick={onStopTask}
                title="Stop task"
                disabled={pendingAction !== null}
              >
                Stop task
              </button>
            )}
          </NoticeActions>
        )}
      </NoticeMessage>

      {/* Portaled: inside the composer's stacking context the timeline's bottom fade
          painted over the overlay and the dialog text. */}
      {showDetails &&
        preview.showDetails &&
        createPortal(
          <div className="modal-overlay" onClick={() => setShowDetails(false)}>
            <ModalDialog
              onClose={() => setShowDetails(false)}
              className="modal task-pause-details-modal"
              onClick={(event) => event.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby={detailsTitleId}
            >
              <div className="modal-header">
                <h2 id={detailsTitleId}>Full message</h2>
                <button
                  type="button"
                  className="modal-close"
                  onClick={() => setShowDetails(false)}
                  aria-label="Close message"
                >
                  ×
                </button>
              </div>
              <div className="modal-body">
                <TaskPauseBannerDetailsContent
                  message={preview.fullText}
                  markdownComponents={markdownComponents}
                />
              </div>
            </ModalDialog>
          </div>,
          document.body,
        )}
    </>
  );
}
