import { ArrowUp, ExternalLink, Glasses, Loader2, X } from "lucide-react";
import { useState } from "react";
import {
  SECOND_OPINION_VERDICT_LABELS,
  type SecondOpinionPoint,
  type SecondOpinionView,
} from "../../shared/second-opinion";
import { MarkdownRenderer } from "../components/MarkdownRenderer";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import {
  useSecondOpinionActions,
  useSecondOpinionReviews,
  type SecondOpinionPanelState,
} from "./context";
import { reviewFacts } from "./labels";
import { SecondOpinionAsk } from "./SecondOpinionAsk";
import "./second-opinion.css";

/** Beside the session: the question to fill in, or one second opinion. */
export function SecondOpinionPanel({
  panel,
  onClose,
  onOpenThread,
}: {
  panel: SecondOpinionPanelState;
  onClose: () => void;
  onOpenThread: (taskId: string) => void | Promise<void>;
}) {
  const reviews = useSecondOpinionReviews();
  const review =
    panel.kind === "review" ? reviews.find((entry) => entry.id === panel.id) : undefined;
  return (
    <aside className="second-opinion-panel" aria-label="Second opinion">
      <header className="second-opinion-header">
        <Glasses size={17} aria-hidden="true" />
        <div className="second-opinion-heading">
          <h2>Second opinion</h2>
          {review && <span>{reviewFacts(review)}</span>}
        </div>
        {review && (
          <button
            type="button"
            className="second-opinion-icon"
            title="Open as a full thread"
            aria-label="Open as a full thread"
            onClick={() => void onOpenThread(review.id)}
          >
            <ExternalLink size={15} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="second-opinion-icon"
          title="Close"
          aria-label="Close second opinion"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {panel.kind === "ask" ? (
        <div className="second-opinion-body">
          <SecondOpinionAsk
            key={`${panel.eventId}\n${panel.question}`}
            eventId={panel.eventId}
            question={panel.question}
          />
        </div>
      ) : review ? (
        <Review key={review.id} review={review} />
      ) : (
        <div className="second-opinion-body">
          <p className="second-opinion-note">This second opinion is no longer here.</p>
        </div>
      )}
    </aside>
  );
}

function Review({ review }: { review: SecondOpinionView }) {
  const actions = useSecondOpinionActions();
  const [chosen, setChosen] = useState<ReadonlySet<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const points = review.result?.points ?? [];
  const toSend = points.filter((point) => chosen.has(point.number));

  /** One action at a time; what went wrong is said here and never lost. */
  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
      return true;
    } catch (reason) {
      setError(ipcErrorMessage(reason));
      return false;
    } finally {
      actions?.refresh();
    }
  };
  const send = async () => {
    if (sending || toSend.length === 0) return;
    setSending(true);
    const sent = await run(() =>
      window.electronAPI.sendSecondOpinion({
        id: review.id,
        points: toSend.map((point) => point.number),
      }),
    );
    setSending(false);
    if (sent) setChosen(new Set());
  };
  const again = () => actions?.ask(review.eventId, review.question);

  return (
    <>
      <div className="second-opinion-body">
        {review.question && <p className="second-opinion-question">{review.question}</p>}
        {review.status === "running" && (
          <div className="second-opinion-running">
            <span className="work-sweep">
              {review.filesRead > 0 ? "Reading the files…" : "Reading the reply…"}
            </span>
            <button
              type="button"
              className="second-opinion-secondary"
              onClick={() =>
                void run(() => window.electronAPI.stopSecondOpinion({ id: review.id }))
              }
            >
              Stop
            </button>
          </div>
        )}
        {(review.status === "failed" || review.status === "stopped") && (
          <div className="second-opinion-running">
            <span>{review.status === "failed" ? review.error : "Stopped before the answer."}</span>
            <button type="button" className="second-opinion-secondary" onClick={again}>
              Ask again
            </button>
          </div>
        )}
        {review.status === "done" && review.stale && (
          <p className="second-opinion-stale">
            Files changed after this was asked, so some points may no longer apply.{" "}
            <button type="button" onClick={again}>
              Ask again
            </button>
          </p>
        )}
        {review.result ? (
          <>
            <div className="second-opinion-verdict" data-verdict={review.result.verdict}>
              {SECOND_OPINION_VERDICT_LABELS[review.result.verdict]}
            </div>
            {review.result.summary && (
              <div className="second-opinion-text">
                <MarkdownRenderer>{review.result.summary}</MarkdownRenderer>
              </div>
            )}
            {points.length > 0 && (
              <ul className="second-opinion-points">
                {points.map((point) => (
                  <Point
                    key={point.number}
                    point={point}
                    checked={chosen.has(point.number)}
                    sent={review.sent.includes(point.number)}
                    disabled={sending}
                    onToggle={() =>
                      setChosen((current) => {
                        const next = new Set(current);
                        if (!next.delete(point.number)) next.add(point.number);
                        return next;
                      })
                    }
                  />
                ))}
              </ul>
            )}
          </>
        ) : (
          review.text && (
            <div className="second-opinion-text">
              <MarkdownRenderer>{review.text}</MarkdownRenderer>
            </div>
          )
        )}
        {points.length > 0 && (
          <button
            type="button"
            className="second-opinion-primary"
            disabled={toSend.length === 0 || sending}
            onClick={() => void send()}
          >
            {toSend.length === 0 ? "Choose a point to send" : `Send ${toSend.length} to session`}
          </button>
        )}
        {review.chat.map((message) =>
          message.from === "app" ? (
            <p key={message.id} className="second-opinion-note">
              {message.text}
            </p>
          ) : (
            <div key={message.id} className="second-opinion-chat" data-from={message.from}>
              <MarkdownRenderer>{message.text}</MarkdownRenderer>
            </div>
          ),
        )}
        {review.answering && (
          <span className="second-opinion-running">
            <Loader2 size={14} className="second-opinion-spin" aria-hidden="true" />
            <span>Thinking</span>
          </span>
        )}
        {error && (
          <p className="second-opinion-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {review.status === "done" && (
        <FollowUp
          label={review.reviewer.label}
          disabled={review.answering}
          onAsk={(text) =>
            run(() =>
              window.electronAPI.sendMessage(review.id, text, undefined, undefined, {
                returnOnAccepted: true,
              }),
            )
          }
        />
      )}
    </>
  );
}

function Point({
  point,
  checked,
  sent,
  disabled,
  onToggle,
}: {
  point: SecondOpinionPoint;
  checked: boolean;
  sent: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const place = point.file ? `${point.file}${point.line ? `:${point.line}` : ""}` : null;
  return (
    <li className="second-opinion-point">
      <input
        type="checkbox"
        aria-label={`Send point ${point.number}`}
        checked={checked}
        disabled={disabled}
        onChange={onToggle}
      />
      <div>
        {(place || point.unsure || sent) && (
          <div className="second-opinion-point-top">
            {place && <code title={place}>{place}</code>}
            {point.unsure && <span>Not sure</span>}
            {sent && <span>Sent</span>}
          </div>
        )}
        <div className="second-opinion-text">
          <MarkdownRenderer>{point.text}</MarkdownRenderer>
        </div>
      </div>
    </li>
  );
}

function FollowUp({
  label,
  disabled,
  onAsk,
}: {
  label: string;
  disabled: boolean;
  onAsk: (text: string) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [asking, setAsking] = useState(false);
  const canAsk = text.trim().length > 0 && !disabled && !asking;
  const ask = async () => {
    if (!canAsk) return;
    setAsking(true);
    if (await onAsk(text.trim())) setText("");
    setAsking(false);
  };
  return (
    <form
      className="second-opinion-follow-up"
      onSubmit={(event) => {
        event.preventDefault();
        void ask();
      }}
    >
      <textarea
        rows={1}
        aria-label={`Ask ${label} more`}
        placeholder={`Ask ${label} more`}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void ask();
        }}
      />
      <button type="submit" disabled={!canAsk} aria-label={`Send to ${label}`}>
        <ArrowUp size={16} aria-hidden="true" />
      </button>
    </form>
  );
}
