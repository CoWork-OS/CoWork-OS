import { useState } from "react";
import {
  CHECK_AGAIN_MESSAGE,
  diagnoseError,
  RETRY_AFTER_ERROR_MESSAGE,
  type ErrorFacts,
  type ErrorNextStep,
} from "../../../shared/error-diagnosis";
import { NoticeActions, NoticeMessage } from "../TaskNotice/TaskNotice";
import { requestTaskDiagnostics } from "../../utils/task-diagnostics";

const STEP_LABEL: Record<ErrorNextStep, string> = {
  open_providers: "Open AI settings",
  switch_model: "Switch model",
  retry: "Try again",
  check_again: "Check again",
  status_page: "Provider status",
  open_permissions: "Open permissions",
  diagnostics: "Diagnostics",
};

/** The fixed message that a button sends to the session. */
const STEP_MESSAGE: Partial<Record<ErrorNextStep, string>> = {
  retry: RETRY_AFTER_ERROR_MESSAGE,
  check_again: CHECK_AGAIN_MESSAGE,
};

function openSettings(tab: "llm" | "system") {
  window.dispatchEvent(new CustomEvent("open-settings", { detail: { tab } }));
}

/**
 * Under an error: what happened in plain words, and the next steps that fit it. "Try again"
 * and "Check again" send a fixed message; nothing from the error text is sent anywhere.
 */
export function ErrorDiagnosisStrip({
  facts,
  taskId,
  canRetry,
  guidance,
  reason,
  alert,
  onSwitchModel,
}: {
  facts: ErrorFacts;
  taskId?: string;
  /** Only the newest error, on a session that isn't working, offers Try again or Check again. */
  canRetry?: boolean;
  /** Replaces the general advice when the run itself calls for something more specific. */
  guidance?: string;
  /** The failure in the provider's or tool's own words. */
  reason?: string;
  /** Opens this session's own model picker. Without it, "Switch model" opens the settings. */
  onSwitchModel?: () => void;
  /** Announce the message to screen readers when it appears. */
  alert?: boolean;
}) {
  const diagnosis = diagnoseError(facts);
  const [retry, setRetry] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  const canSend =
    Boolean(taskId) && canRetry !== false && typeof window.electronAPI?.sendMessage === "function";

  const run = (step: ErrorNextStep) => {
    switch (step) {
      case "switch_model":
        if (onSwitchModel) onSwitchModel();
        else openSettings("llm");
        return;
      case "open_providers":
        openSettings("llm");
        return;
      case "open_permissions":
        openSettings("system");
        return;
      case "status_page":
        if (diagnosis.statusUrl) void window.electronAPI?.openExternal?.(diagnosis.statusUrl);
        return;
      case "diagnostics":
        requestTaskDiagnostics();
        return;
      default: {
        const message = STEP_MESSAGE[step];
        if (!taskId || !message) return;
        setRetry("sending");
        void Promise.resolve(window.electronAPI.sendMessage(taskId, message))
          .then(() => setRetry("sent"))
          .catch(() => setRetry("failed"));
      }
    }
  };

  const steps = diagnosis.steps.filter((step) => !STEP_MESSAGE[step] || canSend);
  return (
    <NoticeMessage
      label="What happened"
      title={diagnosis.title}
      detail={guidance || diagnosis.detail}
      reason={reason}
      role={alert ? "alert" : undefined}
    >
      <NoticeActions>
        {steps.map((step) => (
          <button
            key={step}
            type="button"
            className={`notice-btn${step === steps[0] && step !== "diagnostics" ? " primary" : ""}`}
            disabled={Boolean(STEP_MESSAGE[step]) && (retry === "sending" || retry === "sent")}
            onClick={() => run(step)}
          >
            {STEP_MESSAGE[step] && retry === "sent"
              ? step === "check_again"
                ? "Asked to check again"
                : "Asked to try again"
              : STEP_MESSAGE[step] && retry === "failed"
                ? "Couldn't send. Try again"
                : STEP_LABEL[step]}
          </button>
        ))}
      </NoticeActions>
    </NoticeMessage>
  );
}
