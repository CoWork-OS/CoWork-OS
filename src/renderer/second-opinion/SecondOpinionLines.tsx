import { ChevronRight, Glasses } from "lucide-react";
import { useSecondOpinionActions, useSecondOpinionReviews } from "./context";
import { reviewLine } from "./labels";
import "./second-opinion.css";

/** Under a reply: one quiet line per second opinion about it, which opens it again. */
export function SecondOpinionLines({ eventId }: { eventId: string }) {
  const actions = useSecondOpinionActions();
  const reviews = useSecondOpinionReviews().filter(
    (review) => review.eventId === eventId || review.replyId === eventId,
  );
  if (!actions || reviews.length === 0) return null;
  return (
    <div className="second-opinion-lines">
      {reviews.map((review) => (
        <button
          key={review.id}
          type="button"
          className="second-opinion-line"
          title="Open this second opinion"
          onClick={() => actions.open(review.id)}
        >
          <Glasses size={13} strokeWidth={1.75} aria-hidden="true" />
          <span className={review.status === "running" ? "work-sweep" : undefined}>
            {reviewLine(review)}
          </span>
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
