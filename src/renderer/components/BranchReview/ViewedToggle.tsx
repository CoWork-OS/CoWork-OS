import { Check } from "lucide-react";
import type { ViewedState } from "../../state/viewed-files-store";
import "./viewed-toggle.css";

/** Ticks a changed file off. It stands in the file's heading, which opens and folds the file. */
export function ViewedToggle({
  name,
  state,
  onToggle,
}: {
  name: string;
  state: ViewedState;
  onToggle: (viewed: boolean) => void;
}) {
  const viewed = state === "viewed";
  return (
    <span className="br-viewed-group">
      {state === "changed" && (
        <span className="br-viewed-changed" title="This file changed after you marked it as viewed">
          Changed since
        </span>
      )}
      <button
        type="button"
        role="checkbox"
        className="br-viewed"
        aria-checked={viewed}
        aria-label={`Viewed ${name}`}
        title={viewed ? "Mark as not viewed" : "Mark as viewed and fold the file"}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const file = event.currentTarget.closest("details");
          onToggle(!viewed);
          // Folding a long file would otherwise leave the person somewhere below it.
          requestAnimationFrame(() => file?.scrollIntoView({ block: "nearest" }));
        }}
      >
        <span aria-hidden="true">{viewed && <Check size={11} strokeWidth={3} />}</span>
        Viewed
      </button>
    </span>
  );
}

/** How far the person is. Says nothing before the first tick. */
export function ViewedCount({
  viewed,
  total,
  partial,
}: {
  viewed: number;
  total: number;
  /** More files changed than are listed, so the person can't be done here. */
  partial?: boolean;
}) {
  if (!viewed) return null;
  return (
    <span className="br-viewed-count" role="status">
      {viewed === total && !partial ? "All viewed" : `${viewed} of ${total} viewed`}
      {partial && ", more not shown"}
    </span>
  );
}
