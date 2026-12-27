import { ChevronDown } from "lucide-react";
import { useEffect, useState } from "react";
import {
  SECOND_OPINION_QUESTION_MAX,
  type SecondOpinionPreview,
} from "../../shared/second-opinion";
import { ipcErrorMessage } from "../utils/ipc-error-message";
import { useSecondOpinionActions } from "./context";
import { leavesOut, sendsWhat } from "./labels";
import {
  findReviewer,
  loadReviewers,
  readRememberedReviewer,
  rememberReviewer,
  reviewerId,
  suggestReviewer,
  type ReviewerGroup,
} from "./reviewers";

/** Who to ask, what about, and what is sent: the same form in the menu and in the side panel. */
export function SecondOpinionAsk({
  eventId,
  question: initialQuestion = "",
  onStarted,
}: {
  eventId: string;
  question?: string;
  onStarted?: () => void;
}) {
  const actions = useSecondOpinionActions();
  const taskId = actions?.taskId;
  const provider = actions?.session.provider ?? "";
  const model = actions?.session.model ?? "";
  const [groups, setGroups] = useState<ReviewerGroup[] | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [preview, setPreview] = useState<SecondOpinionPreview | null>(null);
  const [question, setQuestion] = useState(initialQuestion);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadReviewers()
      .then((found) => {
        if (cancelled) return;
        setGroups(found);
        setPicked(
          (current) =>
            current ?? suggestReviewer(found, { provider, model }, readRememberedReviewer()),
        );
      })
      .catch(() => {
        if (!cancelled) setGroups([]);
      });
    return () => {
      cancelled = true;
    };
  }, [model, provider]);

  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    setPreview(null);
    window.electronAPI
      .previewSecondOpinion({ taskId, eventId })
      .then((next) => {
        if (!cancelled) setPreview(next);
      })
      .catch((reason) => {
        if (!cancelled) setError(ipcErrorMessage(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [eventId, taskId]);

  if (!actions) return null;
  const choice = groups && picked ? findReviewer(groups, picked) : null;
  const left = preview ? leavesOut(preview) : null;

  const ask = async () => {
    if (!choice || !picked || starting) return;
    setStarting(true);
    setError(null);
    try {
      const text = question.trim();
      await actions.start({
        eventId,
        reviewer: choice.reviewer,
        ...(text ? { question: text } : {}),
      });
      rememberReviewer(picked);
      onStarted?.();
    } catch (reason) {
      setError(ipcErrorMessage(reason));
      setStarting(false);
    }
  };

  return (
    <form
      className="second-opinion-ask"
      onSubmit={(event) => {
        event.preventDefault();
        void ask();
      }}
    >
      {groups && groups.length === 0 ? (
        <p className="second-opinion-note">Connect a model in Settings to ask for one.</p>
      ) : (
        <label className="second-opinion-reviewer">
          <span className="second-opinion-reviewer-name">
            {choice?.reviewer.label ?? "Loading models…"}
          </span>
          <ChevronDown size={14} aria-hidden="true" />
          <select
            aria-label="Who to ask"
            value={picked ?? ""}
            disabled={!groups || starting}
            onChange={(event) => setPicked(event.target.value)}
          >
            {(groups ?? []).map((group) => (
              <optgroup key={group.type} label={group.name}>
                {group.models.map((entry) => (
                  <option key={entry.key} value={reviewerId(group.type, entry.key)}>
                    {entry.displayName}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      <textarea
        rows={2}
        autoFocus
        aria-label="What should it look at?"
        placeholder="What should it look at? (optional)"
        maxLength={SECOND_OPINION_QUESTION_MAX}
        value={question}
        disabled={starting}
        onChange={(event) => setQuestion(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          void ask();
        }}
      />
      {(preview || !error) && groups?.length !== 0 && (
        <p className="second-opinion-note">
          {choice && preview ? sendsWhat(preview, choice.group.name) : "Checking what changed…"}
          {left && ` ${left}`}
        </p>
      )}
      {error && (
        <p className="second-opinion-error" role="alert">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="second-opinion-primary"
        disabled={!choice || !preview || starting}
      >
        {starting ? "Asking…" : "Ask"}
      </button>
    </form>
  );
}
