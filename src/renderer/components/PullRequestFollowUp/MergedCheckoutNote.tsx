import { useEffect, useRef, useState } from "react";
import type { MergedCheckout, PullRequestRef } from "../../../shared/pull-request-follow-up";
import { hasHostMethod } from "../../host/browser-capabilities";
import "./pull-request-follow-up.css";

/** What became of the session's checkout after the merge, and the last word where it's needed. */
export function MergedCheckoutNote({
  taskId,
  pr,
  checkout,
  onChanged,
}: {
  taskId: string;
  pr: PullRequestRef;
  checkout: MergedCheckout;
  /** Removed, or kept for something this note doesn't say yet. */
  onChanged: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const { removal, text } = checkout;

  // Other files are another decision.
  useEffect(() => setAsking(false), [removal]);
  useEffect(() => {
    // Enter twice must not delete anything.
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  const remove = window.electronAPI?.removeMergedCheckout;
  const canRemove =
    !!removal && hasHostMethod("removeMergedCheckout") && typeof remove === "function";

  const confirm = () => {
    if (!removal) return;
    setRemoving(true);
    setFailed(false);
    void Promise.resolve(remove(taskId, pr.url, removal))
      .then(onChanged)
      .catch(() => setFailed(true))
      .finally(() => {
        setRemoving(false);
        setAsking(false);
      });
  };

  return (
    <div className="prfu-merge">
      <span className="prfu-popover-note" role="status">
        {text}
      </span>
      {canRemove &&
        (asking ? (
          <div role="group" aria-label="Confirm removal" className="prfu-merge-confirm">
            <span>
              Delete this checkout, with the files Git ignores in it? This can't be undone.
            </span>
            <span className="prfu-merge-actions">
              <button
                type="button"
                className="prfu-button prfu-button-primary"
                disabled={removing}
                onClick={confirm}
              >
                {removing ? "Removing…" : "Delete checkout"}
              </button>
              <button
                ref={cancelRef}
                type="button"
                className="prfu-button"
                disabled={removing}
                onClick={() => setAsking(false)}
              >
                Cancel
              </button>
            </span>
          </div>
        ) : (
          <button type="button" className="prfu-button" onClick={() => setAsking(true)}>
            Remove checkout…
          </button>
        ))}
      {failed && <span className="prfu-popover-note">Couldn't remove it. Try again.</span>}
    </div>
  );
}
