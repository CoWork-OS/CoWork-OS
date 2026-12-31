import { useEffect, useRef, useState } from "react";
import { GitMerge } from "lucide-react";
import { isReadyToMerge, type PullRequestStatus } from "../../../shared/pull-request-follow-up";
import type { PullRequestMergeResult } from "../../../shared/pull-request-watch";
import { hasHostMethod } from "../../host/browser-capabilities";
import { ipcErrorMessage } from "../../utils/ipc-error-message";
import "./pull-request-follow-up.css";

/** Merge, asked twice: the second press names the exact commit and where it goes. */
export function PullRequestMerge({
  taskId,
  status,
  account,
  onMerge,
  onChanged,
}: {
  /** The session that opened it. Without one, `onMerge` merges it. */
  taskId?: string;
  status: PullRequestStatus;
  /** The account shown around it. Without one, it is read before the second question. */
  account?: string;
  onMerge?: (headSha: string) => Promise<PullRequestMergeResult>;
  /** Merged, or refused for something the shown status doesn't say yet. */
  onChanged?: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reading, setReading] = useState(false);
  const [active, setActive] = useState("");
  const [merging, setMerging] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const newerCommit = useRef(false);
  const head = status.headSha ?? "";

  // Another commit is another decision. The note that announced it stays.
  useEffect(() => {
    setAsking(false);
    if (!newerCommit.current) setMessage(null);
    newerCommit.current = false;
  }, [head]);
  useEffect(() => {
    if (asking) confirmRef.current?.focus();
  }, [asking]);

  const mergesAs = account ?? active;
  const mergeOpened = window.electronAPI?.mergePullRequest;
  const merge =
    onMerge ??
    (taskId && hasHostMethod("mergePullRequest") && typeof mergeOpened === "function"
      ? (headSha: string) => mergeOpened(taskId, status.url, headSha, mergesAs)
      : null);
  if (!merge) return null;
  if (!isReadyToMerge(status) && !message) return null;

  const ask = async () => {
    setMessage(null);
    if (account === undefined) {
      setReading(true);
      try {
        setActive(await window.electronAPI.getPullRequestAccount(status.url));
      } catch (error) {
        setMessage(ipcErrorMessage(error));
        return;
      } finally {
        setReading(false);
      }
    }
    setAsking(true);
  };

  const confirm = () => {
    setMerging(true);
    setMessage(null);
    void Promise.resolve(merge(head))
      .then((result) => {
        newerCommit.current = !result.merged && result.newerCommit === true;
        setMessage(result.merged ? "Merged." : result.message);
        onChanged?.();
      })
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? "Couldn't merge. Try again." : "Couldn't merge."),
      )
      .finally(() => {
        setMerging(false);
        setAsking(false);
      });
  };

  return (
    <div className="prfu-merge">
      {asking ? (
        <div role="group" aria-label="Confirm merge" className="prfu-merge-confirm">
          <span>
            Merge commit <code>{head.slice(0, 7)}</code> into <code>{status.baseBranch}</code>
            {mergesAs && ` as ${mergesAs}`}?
          </span>
          <span className="prfu-merge-actions">
            <button
              ref={confirmRef}
              type="button"
              className="prfu-button prfu-button-primary"
              disabled={merging}
              onClick={confirm}
            >
              {merging ? "Merging…" : "Merge"}
            </button>
            <button
              type="button"
              className="prfu-button"
              disabled={merging}
              onClick={() => setAsking(false)}
            >
              Cancel
            </button>
          </span>
        </div>
      ) : (
        isReadyToMerge(status) &&
        message !== "Merged." && (
          <button
            type="button"
            className="prfu-button prfu-button-primary"
            disabled={reading}
            onClick={() => void ask()}
          >
            <GitMerge size={13} aria-hidden="true" /> Merge…
          </button>
        )
      )}
      {message && (
        <span className="prfu-popover-note" role="status">
          {message}
        </span>
      )}
    </div>
  );
}
