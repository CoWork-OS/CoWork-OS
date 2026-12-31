import { useCheckoutState } from "./use-checkout-state";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { WorktreeReviewResult } from "../../../shared/types";

export function checkoutSignal(result: Pick<WorktreeReviewResult, "success" | "snapshot">) {
  const snapshot = result.snapshot;
  if (!result.success || !snapshot) return { text: "Check unavailable", warn: true };
  if (snapshot.state === "changed" && snapshot.checkedAt)
    return { text: "Changed after check", warn: true };
  if (snapshot.state === "failed") return { text: "Check failed", warn: true };
  if (snapshot.state === "behind") return { text: "Target advanced", warn: true };
  if (snapshot.pending) return { text: "Pending edits", warn: true };
  if (snapshot.state === "blocked") return { text: "Check blocked", warn: true };
  // With nothing to merge, edits in the project folder are in nobody's way.
  if (snapshot.targetBlock && snapshot.state !== "empty")
    return { text: "Merge blocked", warn: true };
  if (snapshot.state === "passed") {
    return {
      text:
        snapshot.kind === "command"
          ? "Check passed"
          : snapshot.kind === "files"
            ? "Files present"
            : "Formatting only",
      warn: false,
    };
  }
  return undefined;
}

/** The transcript describes the run at the time. This small, separate signal
 * describes the current folder. It only monitors the frontmost result, and
 * the host checks the full revision again at every decision. */
export function CheckoutSignal({ taskId }: { taskId: string }) {
  const reading = useCheckoutState(taskId);
  if (!reading) return null;
  const { result } = reading;
  const signal = checkoutSignal(result);
  if (!signal) return null;
  const latest = result.snapshot?.checkedAt;
  const title = [
    result.snapshot?.head?.slice(0, 8),
    result.snapshot?.targetBlock || result.message,
    latest ? new Date(latest).toLocaleString() : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="br-signal" role="status" data-alert={signal.warn} title={title}>
      {signal.warn ? (
        <AlertCircle size={13} aria-hidden="true" />
      ) : (
        <CheckCircle2 size={13} aria-hidden="true" />
      )}
      <span>{signal.text}</span>
    </span>
  );
}
