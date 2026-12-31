import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, ExternalLink } from "lucide-react";
import { capitalized } from "../../../shared/code-host";
import { visibleText } from "../../../shared/pull-request-follow-up";
import {
  MAX_REVIEW_TEXT,
  visibleCode,
  type PullRequestNote,
  type PullRequestThread,
} from "../../../shared/pull-request-review";
import { pullRequestDrafts, useDraft } from "../../state/pull-request-draft-store";
import { formatHomeSessionTime } from "../../utils/home-sessions";
import { PatchLines } from "../BranchReview/CandidatePatch";
import { GitHubMarkdown, Sentence } from "./GitHubMarkdown";
import { SendsAs } from "./SendsAs";
import { textBoxKeys, useReview, useSend } from "./review-context";

export const TOO_LONG = `At most ${MAX_REVIEW_TEXT.toLocaleString("en-US")} characters fit in one comment.`;

export function When({ at }: { at: number }) {
  if (!at) return null;
  return (
    <time dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString()}>
      {formatHomeSessionTime(at, Date.now())}
    </time>
  );
}

/** Who wrote something, when, and the way to it where it was written. */
export function NoteHead({ note, did }: { note: PullRequestNote; did?: string }) {
  const { words } = useReview();
  return (
    <div className="prr-note-head">
      <span>
        <b>{note.mine ? "You" : note.author}</b>
        {did && ` ${did}`}
      </span>
      <When at={note.at} />
      {note.url && (
        <button
          type="button"
          className="prr-icon"
          aria-label={`Open what ${note.mine ? "you" : note.author} wrote on ${words.name}`}
          title={`Open on ${words.name}`}
          onClick={() => void window.electronAPI?.openExternal?.(note.url!)}
        >
          <ExternalLink size={12} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

export function NoteBody({ note }: { note: PullRequestNote }) {
  const [shown, setShown] = useState(!note.hidden);
  if (!shown)
    return (
      <p className="prr-quiet">
        Somebody hid this on GitHub.{" "}
        <button type="button" className="prr-link" onClick={() => setShown(true)}>
          Show it
        </button>
      </p>
    );
  return note.body.trim() ? <GitHubMarkdown>{note.body}</GitHubMarkdown> : null;
}

/** The reply button or box; `children` are the thread's other actions, kept in the same row. */
function Reply({ thread, children }: { thread: PullRequestThread; children?: ReactNode }) {
  const { target, account, reload } = useReview();
  const text = useDraft(target.url, (draft) => draft.replies[thread.id] ?? "");
  const [open, setOpen] = useState(text !== "");
  const { busy, message, send } = useSend();
  const button = useRef<HTMLButtonElement>(null);
  const wantsFocus = useRef(false);
  const problem = text.length > MAX_REVIEW_TEXT ? TOO_LONG : "";
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => button.current?.focus());
  };
  const reply = async () => {
    if (!text.trim() || problem) return;
    const result = await send(() =>
      window.electronAPI.replyToPullRequestThread(target, thread.id, text, account),
    );
    // The name beside the button is out of date then.
    if (result && !result.ok && result.reason === "account_changed") await reload();
    if (!result?.ok) return;
    if ((pullRequestDrafts.get(target.url).replies[thread.id] ?? "") === text) {
      pullRequestDrafts.setReply(target.url, thread.id, "");
      close();
    }
    await reload();
  };
  if (!open)
    return (
      <>
        <button
          ref={button}
          type="button"
          className="prr-button"
          onClick={() => {
            wantsFocus.current = true;
            setOpen(true);
          }}
        >
          {text ? "Continue your reply" : "Reply"}
        </button>
        {children}
        {message && (
          <span role="status" className="prr-quiet">
            <Sentence>{message}</Sentence>
          </span>
        )}
      </>
    );
  return (
    <div className="prr-box">
      <textarea
        ref={(box) => {
          if (box && wantsFocus.current) box.focus();
          wantsFocus.current = false;
        }}
        aria-label={thread.path ? `Reply on ${thread.path}` : "Reply in the conversation"}
        placeholder="Your reply"
        value={text}
        rows={3}
        onChange={(event) =>
          pullRequestDrafts.setReply(target.url, thread.id, event.currentTarget.value)
        }
        onKeyDown={textBoxKeys(close, () => void reply())}
      />
      {(message || problem) && (
        <p role="alert" className="prr-problem">
          <Sentence>{message || problem}</Sentence>
        </p>
      )}
      <div className="prr-actions">
        <button
          type="button"
          className="prr-button primary"
          aria-disabled={busy || !text.trim() || !!problem}
          onClick={() => void reply()}
        >
          {busy ? "Sending…" : "Send reply"}
        </button>
        <button type="button" className="prr-button" onClick={close}>
          Cancel
        </button>
        {children}
        <SendsAs account={account} />
      </div>
    </div>
  );
}

/** One conversation about a line. */
export function ThreadCard({
  thread,
  atLine = false,
  onShow,
}: {
  thread: PullRequestThread;
  /** The line is right above, so it needs no name. */
  atLine?: boolean;
  /** In the discussion: shows the line in the changes. */
  onShow?: () => void;
}) {
  const { target, words, reload } = useReview();
  const { busy, message, send } = useSend();
  const [open, setOpen] = useState(!thread.resolved);
  const card = useRef<HTMLElement>(null);
  const [resolved, setResolved] = useState(thread.resolved);
  if (resolved !== thread.resolved) {
    setResolved(thread.resolved);
    setOpen(!thread.resolved);
  }
  // Resolving folds the card, and the button that did it goes with it.
  const acted = useRef(false);
  useEffect(() => {
    if (!acted.current) return;
    acted.current = false;
    if (document.activeElement === document.body) card.current?.focus();
  }, [thread.resolved]);
  const [first] = thread.notes;
  const line = thread.line ? `:${thread.line}` : "";
  const place = visibleCode(`${thread.path}${line}`);
  const label = place ? `conversation on ${place}` : "conversation";
  const may = thread.resolved ? thread.canReopen : thread.canResolve;
  const resolve = may && (
    <button type="button" className="prr-button" aria-disabled={busy} onClick={() => void change()}>
      {thread.resolved ? "Reopen" : "Resolve"}
    </button>
  );
  const change = async () => {
    const result = await send(() =>
      window.electronAPI.resolvePullRequestThread(target, thread.id, !thread.resolved),
    );
    if (!result?.ok) return;
    acted.current = true;
    await reload();
  };
  return (
    <article
      ref={card}
      className="prr-card prr-thread"
      data-thread-id={thread.id}
      tabIndex={-1}
      aria-label={capitalized(label)}
    >
      <header className="prr-thread-head">
        {thread.resolved && (
          <button
            type="button"
            className="prr-icon prr-fold"
            aria-expanded={open}
            aria-label={`Resolved ${label}`}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        )}
        {!thread.path ? (
          <span className="prr-quiet">Conversation</span>
        ) : onShow && !thread.outdated ? (
          <button
            type="button"
            className="prr-link prr-path"
            title="Show in the changes"
            onClick={onShow}
          >
            {place}
          </button>
        ) : onShow ? (
          <span className="prr-path">{place}</span>
        ) : (
          !atLine && (
            <span className="prr-quiet">
              {thread.line
                ? `${thread.side === "LEFT" ? "Old line" : "Line"} ${thread.line}`
                : "On the whole file"}
            </span>
          )
        )}
        {thread.resolved && <span className="prr-tag">Resolved</span>}
        {thread.outdated && <span className="prr-tag">Outdated</span>}
        {!open && (
          <span className="prr-snippet">
            {first.author}: {visibleText(first.body, 160)}
          </span>
        )}
      </header>
      {open && (
        <>
          {onShow && thread.excerpt && (
            <div className="br-diff prr-excerpt" dir="ltr">
              <PatchLines
                text={visibleCode(thread.excerpt)}
                path={thread.path}
                split={false}
                hideSpace={false}
                query=""
              />
            </div>
          )}
          {thread.leftOut > 0 && (
            <p className="prr-quiet">
              {thread.leftOut === 1
                ? "1 earlier reply is"
                : `${thread.leftOut} earlier replies are`}{" "}
              only on {words.name}.
            </p>
          )}
          {thread.notes.map((note) => (
            <div key={note.id} className="prr-note">
              <NoteHead note={note} />
              <NoteBody note={note} />
            </div>
          ))}
          <div className="prr-actions">
            {thread.canReply ? <Reply thread={thread}>{resolve}</Reply> : resolve}
          </div>
          {message && (
            <p role="alert" className="prr-problem">
              <Sentence>{message}</Sentence>
            </p>
          )}
        </>
      )}
    </article>
  );
}
