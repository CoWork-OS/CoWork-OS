import { useState } from "react";

/**
 * The words sent when you ask the agent to fix an interactive answer that broke. Fixed text:
 * nothing from the broken answer is quoted into your message.
 */
export const ASK_TO_FIX_MESSAGE =
  "The interactive part of your last answer couldn't be shown or stopped working. Please fix it and show it again.";

/** "Ask to fix": sends the agent a follow-up to repair a broken interactive answer. */
export function AskToFixButton({ taskId }: { taskId: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  if (typeof window.electronAPI?.sendMessage !== "function") return null;
  return (
    <button
      type="button"
      className="as-fix-button"
      disabled={state === "sending" || state === "sent"}
      onClick={() => {
        setState("sending");
        void Promise.resolve(window.electronAPI.sendMessage(taskId, ASK_TO_FIX_MESSAGE))
          .then(() => setState("sent"))
          .catch(() => setState("failed"));
      }}
    >
      {state === "sent" ? "Asked" : state === "failed" ? "Try again" : "Ask to fix"}
    </button>
  );
}
