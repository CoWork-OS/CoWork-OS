import { useRef, useState } from "react";
import {
  MAX_REVIEW_TEXT,
  visibleCode,
  type PullRequestFile,
} from "../../../shared/pull-request-review";
import {
  pullRequestDrafts,
  useDraft,
  type PlacedDraft,
} from "../../state/pull-request-draft-store";
import { GitHubMarkdown } from "./GitHubMarkdown";
import { lostReason } from "./place-drafts";
import { focusLine, textBoxKeys, useReview } from "./review-context";
import { TOO_LONG } from "./ThreadCard";

const useDraftComment = (pullRequest: string, id: string) =>
  useDraft(pullRequest, (draft) => draft.comments.find((comment) => comment.id === id));

/**
 * One comment of the person's that isn't on GitHub yet, below its line: the box they write it in,
 * or its text. Leaving the box never throws text away.
 */
export function DraftCard({ id, line }: { id: string; line: number }) {
  const { target, focusNext } = useReview();
  const comment = useDraftComment(target.url, id);
  const [folded, setFolded] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const wantsFocus = useRef(focusNext.current === id);
  if (!comment) return null;
  const { side, body, saved, added } = comment;
  const change = (next: Partial<typeof comment> | null) =>
    pullRequestDrafts.updateComment(target.url, id, (before) => next && { ...before, ...next });
  const where = `${side === "LEFT" ? "old " : ""}line ${line}`;
  const tooLong = body.length > MAX_REVIEW_TEXT;
  /** The keyboard goes on from the line. */
  const back = () => focusLine(card.current, side, line);
  const remove = () => {
    back();
    change(null);
  };
  const add = () => {
    if (!body.trim() || tooLong) return;
    back();
    change({ added: true, saved: undefined });
  };
  const leave = () => {
    if (saved !== undefined && (body === saved || !body.trim())) {
      back();
      change({ body: saved, added: true, saved: undefined });
    } else if (!body.trim()) remove();
    else {
      back();
      setFolded(true);
    }
  };
  const write = () => {
    wantsFocus.current = true;
    setFolded(false);
    if (added) change({ added: false, saved: body });
  };

  if (!added && !folded)
    return (
      <div ref={card} className="prr-card prr-box prr-draft" data-draft-id={id}>
        <textarea
          ref={(box) => {
            if (box && wantsFocus.current) box.focus();
            wantsFocus.current = false;
            if (focusNext.current === id) focusNext.current = null;
          }}
          aria-label={`Comment on ${where}`}
          placeholder={`Comment on ${where}`}
          value={body}
          rows={3}
          onChange={(event) => change({ body: event.currentTarget.value })}
          onKeyDown={textBoxKeys(leave, add)}
        />
        {tooLong && (
          <p role="alert" className="prr-problem">
            {TOO_LONG}
          </p>
        )}
        <div className="prr-actions">
          <button
            type="button"
            className="prr-button primary"
            aria-disabled={!body.trim() || tooLong}
            onClick={add}
          >
            {saved === undefined ? "Add comment" : "Save"}
          </button>
          <button type="button" className="prr-button" onClick={leave}>
            Cancel
          </button>
          <span className="prr-quiet">It waits here until you send your review.</span>
        </div>
      </div>
    );
  return (
    <div ref={card} className="prr-card prr-draft" data-draft-id={id}>
      <div className="prr-note-head">
        <b>You</b>
        <span className="prr-tag waiting">{added ? "Not sent yet" : "Not added yet"}</span>
      </div>
      <GitHubMarkdown>{body}</GitHubMarkdown>
      <div className="prr-actions">
        <button
          type="button"
          className="prr-button"
          aria-label={`${added ? "Edit" : "Continue"} your comment on ${where}`}
          onClick={write}
        >
          {added ? "Edit" : "Continue"}
        </button>
        {saved === undefined ? (
          <button
            type="button"
            className="prr-button"
            aria-label={`Remove your comment on ${where}`}
            onClick={remove}
          >
            Remove
          </button>
        ) : (
          <button
            type="button"
            className="prr-button"
            onClick={() => {
              back();
              change({ body: saved, added: true, saved: undefined });
            }}
          >
            Undo the change
          </button>
        )}
      </div>
    </div>
  );
}

/** Comments whose line a newer commit took away. They stay until the person decides. */
export function LostDrafts({
  comments,
  files,
}: {
  comments: readonly PlacedDraft[];
  files: readonly PullRequestFile[];
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  if (comments.length === 0) return null;
  return (
    <section className="prr-lost" aria-labelledby="prr-lost">
      <h2 id="prr-lost" ref={heading} tabIndex={-1}>
        {comments.length === 1
          ? "One of your comments has lost its line"
          : `${comments.length} of your comments have lost their lines`}
      </h2>
      {comments.map((comment) => (
        <LostDraft
          key={comment.id}
          comment={comment}
          reason={lostReason(comment, files)}
          onDone={() => heading.current?.focus()}
        />
      ))}
    </section>
  );
}

function LostDraft({
  comment,
  reason,
  onDone,
}: {
  comment: PlacedDraft;
  reason: string;
  onDone: () => void;
}) {
  const { target } = useReview();
  const { id, path, line, quote } = comment;
  const body = useDraftComment(target.url, id)?.body ?? "";
  const place = visibleCode(`${path}:${line}`);
  return (
    <div className="prr-card prr-draft">
      <div className="prr-note-head">
        <span className="prr-path">{place}</span>
        <span className="prr-tag waiting">Won't be sent</span>
      </div>
      <p className="prr-quiet">{reason}</p>
      {quote.trim() && (
        <code className="prr-was" dir="ltr">
          {visibleCode(quote)}
        </code>
      )}
      <GitHubMarkdown>{body}</GitHubMarkdown>
      <div className="prr-actions">
        <button
          type="button"
          className="prr-button"
          onClick={() => {
            onDone();
            pullRequestDrafts.update(target.url, (draft) => ({
              ...draft,
              text: [draft.text.trimEnd(), `\`${path}:${line}\`\n\n${body}`]
                .filter(Boolean)
                .join("\n\n"),
              comments: draft.comments.filter((one) => one.id !== id),
            }));
          }}
        >
          Move to the review text
        </button>
        <button
          type="button"
          className="prr-button"
          aria-label={`Remove your comment on ${place}`}
          onClick={() => {
            onDone();
            pullRequestDrafts.updateComment(target.url, id, () => null);
          }}
        >
          Remove
        </button>
      </div>
    </div>
  );
}
