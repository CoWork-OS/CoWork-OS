import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import {
  commentOnlyReason,
  reviewAction,
  reviewProblem,
  type PullRequestPage,
  type ReviewEvent,
} from "../../../shared/pull-request-review";
import {
  pullRequestDrafts,
  useDraft,
  useDraftsStored,
  type PlacedDraft,
} from "../../state/pull-request-draft-store";
import { Sentence } from "./GitHubMarkdown";
import { SendsAs } from "./SendsAs";
import { textBoxKeys, useReview, useSend } from "./review-context";

const CHOICES: ReadonlyArray<{ event: ReviewEvent; label: string; about: string }> = [
  { event: "COMMENT", label: "Comment", about: "Say something without deciding." },
  { event: "APPROVE", label: "Approve", about: "It can be merged as it is." },
  { event: "REQUEST_CHANGES", label: "Request changes", about: "It shouldn't be merged yet." },
];

const comments = (count: number) => (count === 1 ? "1 comment" : `${count} comments`);

/** The bar at the bottom: how much waits, and the panel that sends it. */
export function FinishReview({
  page,
  filesRead,
  drafts,
  placed,
  newer,
  onOutdated,
  onShowNewer,
  onShowDraft,
}: {
  page: PullRequestPage;
  /** Whether the changes of this commit are here, so that every line comment has its place. */
  filesRead: boolean;
  drafts: readonly PlacedDraft[];
  placed: ReadonlyMap<string, number | undefined>;
  newer: boolean;
  /** A newer commit is there, or another account is active, than the one shown. */
  onOutdated: () => void;
  onShowNewer: () => void;
  onShowDraft: (draft: PlacedDraft) => void;
}) {
  const { target, words, reload } = useReview();
  const text = useDraft(target.url, (draft) => draft.text);
  const chosen = useDraft(target.url, (draft) => draft.event);
  const replies = useDraft(target.url, (draft) => Object.keys(draft.replies).length);
  const stored = useDraftsStored();
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState("");
  const { busy, message, send, clear } = useSend();
  const toggle = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) box.current?.focus();
  }, [open]);
  // What stopped the last try belongs to the commit it was for.
  useEffect(clear, [page.headSha, clear]);

  const written = drafts.filter((draft) => !draft.empty);
  const hasLine = (draft: PlacedDraft) => !filesRead || placed.get(draft.id) !== undefined;
  const waiting = written.filter((draft) => draft.added && hasLine(draft));
  const unfinished = written.filter((draft) => !draft.added && hasLine(draft));
  const lost = written.length - waiting.length - unfinished.length;
  const onlyComment = commentOnlyReason(page);
  const event = onlyComment ? "COMMENT" : chosen;
  /** What is sent, with the lines as they are now. */
  const review = () => {
    const ready = new Set(waiting.map((draft) => draft.id));
    const comments = pullRequestDrafts
      .get(target.url)
      .comments.filter((comment) => ready.has(comment.id));
    return {
      comments,
      review: {
        headSha: page.headSha,
        event,
        body: text,
        comments: comments.map(({ id, path, side, line, body }) => ({
          path,
          side,
          line: placed.get(id) ?? line,
          body,
        })),
      },
    };
  };
  const problem = open
    ? written.length > 0 && !filesRead
      ? "Reading the changes first."
      : reviewProblem(review().review, page)
    : "";
  const close = () => {
    setOpen(false);
    toggle.current?.focus();
  };
  const submit = async () => {
    if (problem || busy) return;
    const { comments: sending, review: body } = review();
    const result = await send(() =>
      window.electronAPI.submitPullRequestReview(target, body, page.account),
    );
    if (!result) return;
    if (!result.ok) {
      if (result.reason === "newer_commit" || result.reason === "account_changed") onOutdated();
      return;
    }
    // Only what was sent goes. Anything typed meanwhile stays.
    const gone = new Map(sending.map((comment) => [comment.id, comment.body]));
    pullRequestDrafts.update(target.url, (draft) => ({
      ...draft,
      text: draft.text === text ? "" : draft.text,
      event: "COMMENT",
      comments: draft.comments.filter(({ id, body: now }) => gone.get(id) !== now),
    }));
    pullRequestDrafts.flush();
    setSent(result.note ?? `Your review is on ${words.name}`);
    close();
    await reload();
  };

  const state = [
    sent,
    waiting.length > 0 &&
      `${comments(waiting.length)} ${waiting.length === 1 ? "waits" : "wait"} to be sent`,
    unfinished.length > 0 && `${comments(unfinished.length)} not added yet`,
    lost > 0 && `${comments(lost)} without a line`,
    replies > 0 && (replies === 1 ? "1 unsent reply" : `${replies} unsent replies`),
    !open && text.trim() && "Review text written",
  ].filter(Boolean);
  return (
    <div className="prr-finish">
      {open && (
        <section
          id="prr-finish"
          className="prr-panel"
          aria-labelledby="prr-finish-title"
          onKeyDown={(press) => {
            if (press.key !== "Escape" || press.nativeEvent.isComposing) return;
            press.preventDefault();
            press.stopPropagation();
            close();
          }}
        >
          <h2 id="prr-finish-title">Finish your review</h2>
          <textarea
            ref={box}
            aria-label="Review text"
            placeholder="What do you think of these changes?"
            rows={4}
            value={text}
            onChange={(change) => {
              const next = change.currentTarget.value;
              pullRequestDrafts.update(target.url, (draft) => ({ ...draft, text: next }));
            }}
            onKeyDown={textBoxKeys(close, () => void submit())}
          />
          {onlyComment ? (
            <p className="prr-quiet">{onlyComment}</p>
          ) : (
            <fieldset className="prr-choices">
              <legend className="prr-hidden">Your decision</legend>
              {CHOICES.map((choice) => (
                <label key={choice.event} data-checked={event === choice.event}>
                  <input
                    type="radio"
                    name="prr-event"
                    checked={event === choice.event}
                    onChange={() =>
                      pullRequestDrafts.update(target.url, (draft) => ({
                        ...draft,
                        event: choice.event,
                      }))
                    }
                  />
                  <span>
                    <b>{choice.label}</b>
                    <small>{choice.about}</small>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {unfinished.length > 0 && (
            <p className="prr-quiet">
              {unfinished.length === 1
                ? "One comment isn't added yet, so it stays here."
                : `${unfinished.length} comments aren't added yet, so they stay here.`}{" "}
              <button
                type="button"
                className="prr-link"
                onClick={() => {
                  setOpen(false);
                  onShowDraft(unfinished[0]);
                }}
              >
                {unfinished.length === 1 ? "Show it" : "Show the first"}
              </button>
            </p>
          )}
          {message && (
            <p role="alert" className="prr-problem">
              <Sentence>{message}</Sentence>
            </p>
          )}
          <div className="prr-actions">
            {newer ? (
              <button type="button" className="prr-button primary" onClick={onShowNewer}>
                Show the newer commit
              </button>
            ) : (
              <button
                type="button"
                className="prr-button primary"
                aria-disabled={!!problem || busy}
                aria-describedby={`prr-finish-account${problem ? " prr-finish-problem" : ""}`}
                onClick={() => void submit()}
              >
                {busy ? "Sending…" : reviewAction(event, page.headSha)}
              </button>
            )}
            <button type="button" className="prr-button" onClick={close}>
              Close
            </button>
            {!newer && <SendsAs id="prr-finish-account" account={page.account} />}
            {newer && !message ? (
              <span className="prr-quiet">
                A newer commit is on {words.name}. Look at it first.
              </span>
            ) : (
              problem && (
                <span id="prr-finish-problem" className="prr-quiet">
                  {problem}
                </span>
              )
            )}
          </div>
        </section>
      )}
      <div className="prr-bar">
        <span role="status">
          {state.length > 0 ? state.join(" · ") : "Nothing written yet"}
          {!stored && (
            <span className="prr-problem">
              {" "}
              This computer has no room to keep it, so send it before you quit.
            </span>
          )}
        </span>
        <button
          ref={toggle}
          type="button"
          className="prr-button"
          aria-expanded={open}
          aria-controls={open ? "prr-finish" : undefined}
          onClick={() => {
            setSent("");
            setOpen(!open);
          }}
        >
          Finish your review
          {open ? (
            <ChevronDown size={14} aria-hidden="true" />
          ) : (
            <ChevronUp size={14} aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}
