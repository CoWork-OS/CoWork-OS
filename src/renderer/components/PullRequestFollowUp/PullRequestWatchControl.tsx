import { useState } from "react";
import { Eye } from "lucide-react";
import type { PullRequestRef } from "../../../shared/pull-request-follow-up";
import {
  canKeepGoing,
  describeWatch,
  type PullRequestWatch,
} from "../../../shared/pull-request-watch";
import { setPullRequestWatches } from "../../state/pull-request-watch-store";
import "./pull-request-follow-up.css";

/** Electron puts "Error invoking remote method '…': Error: " before what the app said. */
export function plainError(error: unknown, fallback: string): string {
  const text = error instanceof Error ? error.message : "";
  return text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, "") || fallback;
}

export function usePullRequestWatchActions(taskId: string, pr: PullRequestRef) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = (change: () => Promise<PullRequestWatch[]>, fallback: string) => {
    setBusy(true);
    setError(null);
    void Promise.resolve(change())
      .then(setPullRequestWatches)
      .catch((reason: unknown) => setError(plainError(reason, fallback)))
      .finally(() => setBusy(false));
  };
  return {
    busy,
    error,
    start: () =>
      run(() => window.electronAPI.watchPullRequest(taskId, pr.url), "Couldn't start watching."),
    stop: () =>
      run(() => window.electronAPI.unwatchPullRequest(taskId, pr.url), "Couldn't stop watching."),
  };
}

/** Turns background watching of one pull request on and off, and says what it is doing. */
export function PullRequestWatchControl({
  taskId,
  pr,
  watch,
  askable,
}: {
  taskId: string;
  pr: PullRequestRef;
  watch: PullRequestWatch | undefined;
  /** False when the session's agent only takes messages the person sends. */
  askable: boolean;
}) {
  const { busy, error, start, stop } = usePullRequestWatchActions(taskId, pr);
  return (
    <div className="prfu-watch">
      {watch ? (
        <>
          <span className="prfu-section-label">
            <Eye size={12} aria-hidden="true" /> Watching
          </span>
          <p className="prfu-watch-text" role="status">
            {describeWatch(watch)}
          </p>
          <span className="prfu-merge-actions">
            {canKeepGoing(watch) && (
              <button type="button" className="prfu-button" disabled={busy} onClick={start}>
                Keep going
              </button>
            )}
            <button type="button" className="prfu-button" disabled={busy} onClick={stop}>
              Stop watching
            </button>
          </span>
        </>
      ) : (
        <>
          <button type="button" className="prfu-button" disabled={busy} onClick={start}>
            <Eye size={13} aria-hidden="true" /> {busy ? "Starting…" : "Watch until it can merge"}
          </button>
          <p className="prfu-watch-text">
            {askable
              ? "CoWork OS keeps checking after you leave and asks this session to fix problems. You decide when it merges."
              : "CoWork OS keeps checking after you leave and tells you when something needs fixing. This session only takes messages from you."}
          </p>
        </>
      )}
      {error && (
        <p className="prfu-watch-text prfu-failing" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
