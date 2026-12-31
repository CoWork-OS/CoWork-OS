import { Check, CircleDashed, CircleSlash, ExternalLink, X } from "lucide-react";
import { hostWords } from "../../../shared/code-host";
import { visibleText } from "../../../shared/pull-request-follow-up";
import type {
  PullRequestCheck,
  PullRequestEntry,
  PullRequestPage,
  PullRequestThread,
  ReviewOutcome,
} from "../../../shared/pull-request-review";
import { GitHubMarkdown } from "./GitHubMarkdown";
import { NoteBody, NoteHead, ThreadCard } from "./ThreadCard";

const OUTCOME_TEXT: Record<ReviewOutcome, string> = {
  commented: "reviewed",
  approved: "approved",
  changes_requested: "requested changes",
  dismissed: "reviewed. The review was dismissed",
};

const CHECK_TEXT: Record<PullRequestCheck["outcome"], string> = {
  failed: "Failed",
  cancelled: "Cancelled",
  pending: "Running",
  passed: "Passed",
};
const CHECK_ICONS = { failed: X, cancelled: CircleSlash, pending: CircleDashed, passed: Check };

const openAddress = (url: string) => void window.electronAPI?.openExternal?.(url);

function CheckList({ checks }: { checks: readonly PullRequestCheck[] }) {
  return (
    <ul className="prr-checks">
      {checks.map((check, index) => {
        const Icon = CHECK_ICONS[check.outcome];
        return (
          // Two runs of one check can share a name.
          <li key={index} data-outcome={check.outcome}>
            <Icon size={13} aria-hidden="true" />
            {check.url ? (
              <button
                type="button"
                className="prr-link"
                title={check.url}
                onClick={() => openAddress(check.url!)}
              >
                {check.name}
              </button>
            ) : (
              <span>{check.name}</span>
            )}
            <span className="prr-quiet">{CHECK_TEXT[check.outcome]}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Checks({ page }: { page: PullRequestPage }) {
  const { name } = hostWords(page.status);
  const passed = page.checks.filter((check) => check.outcome === "passed");
  const others = page.checks.filter((check) => check.outcome !== "passed");
  return (
    <section className="prr-section" aria-labelledby="prr-checks">
      <h2 id="prr-checks">Checks</h2>
      {page.checks.length === 0 && <p className="prr-quiet">No checks ran on this commit.</p>}
      {others.length > 0 && <CheckList checks={others} />}
      {passed.length > 0 && (
        <details className="prr-passed">
          <summary>
            {passed.length === 1 ? "1 check passed" : `${passed.length} checks passed`}
          </summary>
          <CheckList checks={passed} />
        </details>
      )}
      {page.leftOut.checks > 0 && (
        <p className="prr-quiet">
          {page.leftOut.checks} more checks are only on {name}.
        </p>
      )}
    </section>
  );
}

function Entry({
  entry,
  onShowThread,
}: {
  entry: PullRequestEntry;
  onShowThread: (thread: PullRequestThread) => void;
}) {
  if (entry.kind === "thread")
    return <ThreadCard thread={entry.thread} onShow={() => onShowThread(entry.thread)} />;
  const { note } = entry;
  return (
    <article
      className="prr-card"
      data-outcome={entry.kind === "review" ? entry.outcome : undefined}
      aria-label={`${entry.kind === "review" ? "Review" : "Comment"} by ${note.author}`}
    >
      <NoteHead
        note={note}
        did={entry.kind === "review" ? OUTCOME_TEXT[entry.outcome] : undefined}
      />
      <NoteBody note={note} />
    </article>
  );
}

/** The description, the checks, and what people said, oldest first. */
export function Discussion({
  page,
  onShowThread,
}: {
  page: PullRequestPage;
  onShowThread: (thread: PullRequestThread) => void;
}) {
  const { entries, leftOut } = page;
  const { name } = hostWords(page.status);
  return (
    <div className="prr-discussion">
      <section className="prr-section" aria-labelledby="prr-description">
        <h2 id="prr-description">Description</h2>
        {visibleText(page.body, 10) ? (
          <GitHubMarkdown>{page.body}</GitHubMarkdown>
        ) : (
          <p className="prr-quiet">{page.author} wrote no description.</p>
        )}
      </section>
      <Checks page={page} />
      <section className="prr-section" aria-labelledby="prr-discussion">
        <h2 id="prr-discussion">Comments and reviews</h2>
        {leftOut.entries > 0 && (
          <p className="prr-quiet">
            {leftOut.entries === 1 ? "1 older entry is" : `${leftOut.entries} older entries are`}{" "}
            only on {name}.
            <button type="button" className="prr-link" onClick={() => openAddress(page.status.url)}>
              Open on {name} <ExternalLink size={12} aria-hidden="true" />
            </button>
          </p>
        )}
        {entries.length === 0 && <p className="prr-quiet">Nobody has written anything yet.</p>}
        {entries.map((entry) => (
          <Entry key={entry.id} entry={entry} onShowThread={onShowThread} />
        ))}
      </section>
    </div>
  );
}
