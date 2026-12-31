import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { hostWords, itemName, itemPlace } from "../../../shared/code-host";
import {
  parsePullRequestUrl,
  pullRequestHeadline,
  pullRequestTone,
} from "../../../shared/pull-request-follow-up";
import type {
  PullRequestPage,
  PullRequestTarget,
  PullRequestThread,
} from "../../../shared/pull-request-review";
import { mayRestoreFocus } from "../../hooks/usePaneNavigation";
import { useDraftComments, type PlacedDraft } from "../../state/pull-request-draft-store";
import { loadPullRequest, usePullRequest } from "../../state/pull-request-review-store";
import { PullRequestMerge } from "../PullRequestFollowUp/PullRequestMerge";
import { Changes, type Reveal } from "./Changes";
import { Discussion } from "./Discussion";
import { LostDrafts } from "./DraftCard";
import { FinishReview } from "./FinishReview";
import { Sentence } from "./GitHubMarkdown";
import { placeDrafts } from "./place-drafts";
import { usePullRequestView } from "./pull-request-view";
import { ReviewContext } from "./review-context";
import { When } from "./ThreadCard";
import "./pull-request-review.css";

/** The host works out whether a pull request merges cleanly only when asked. */
const ASK_AGAIN_MS = 4_000;
const ASK_AGAIN_TIMES = 5;
const CHECKS_MS = 45_000;

const NO_FILES: readonly never[] = [];

function Branches({ page }: { page: PullRequestPage }) {
  const { headBranch, baseBranch } = page.status;
  if (!headBranch) return null;
  const head = page.headOwner ? `${page.headOwner}:${headBranch}` : headBranch;
  return (
    <span className="prr-branches">
      <code>{head}</code> → <code>{baseBranch}</code>
    </span>
  );
}

/** One pull request: what it is, what people say, what it changes, and the person's review of it. */
export function PullRequestReviewPage({
  target,
  scroller,
  sessionLabel,
  onSession,
  onBack,
}: {
  target: PullRequestTarget;
  /** What scrolls around the page. */
  scroller: RefObject<HTMLElement | null>;
  /** What an agent session would do, or that one is open; nothing when none can. */
  sessionLabel: (page: PullRequestPage) => string;
  onSession: (page: PullRequestPage) => void;
  onBack: () => void;
}) {
  const { page, files, loading, loadingFiles, problem, filesProblem, newer } =
    usePullRequest(target);
  const [view, setView] = usePullRequestView(target.url);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const back = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef<string | null>(null);
  const pr = parsePullRequestUrl(target.url);
  const { tab } = view;
  const words = hostWords(pr);

  useEffect(() => {
    if (mayRestoreFocus()) back.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const load = () => void loadPullRequest(target, { follow: false, force: false });
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [target]);
  const asked = useRef(0);
  const { state, mergeKnown, checks, fetchedAt = 0 } = page?.status ?? {};
  const isOpen = state === "open" || state === "draft";
  const again = !isOpen
    ? 0
    : !mergeKnown && asked.current < ASK_AGAIN_TIMES
      ? ASK_AGAIN_MS
      : checks?.pending
        ? CHECKS_MS
        : 0;
  useEffect(() => {
    if (!again || newer) return;
    const timer = setTimeout(() => {
      if (document.hidden) return;
      asked.current++;
      void loadPullRequest(target, { follow: false });
    }, again);
    return () => clearTimeout(timer);
  }, [again, newer, target, fetchedAt]);

  // Each tab comes back where it was, also after leaving Work.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = view.scroll[tab];
    const remember = () => {
      view.scroll[tab] = element.scrollTop;
    };
    element.addEventListener("scroll", remember, { passive: true });
    return () => element.removeEventListener("scroll", remember);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per tab, when it has content
  }, [tab, !!page, !!files]);

  const drafts = useDraftComments(target.url);
  const list = files?.files ?? NO_FILES;
  const placed = useMemo(() => placeDrafts(drafts, list), [drafts, list]);
  const lost = useMemo(
    () => (files ? drafts.filter((draft) => placed.get(draft.id) === undefined) : NO_FILES),
    [files, drafts, placed],
  );
  const show = (path: string, id: string, line?: number) => {
    setView({
      tab: "changes",
      folds: new Map(view.folds).set(path, true),
      ...(view.file && view.file !== path ? { file: "" } : {}),
    });
    setReveal({ path, id, line });
  };
  const showThread = (thread: PullRequestThread) =>
    show(thread.path, thread.id, thread.side === "RIGHT" ? thread.line : undefined);
  const showDraft = (draft: PlacedDraft) => show(draft.path, draft.id);
  const account = page?.account ?? "";
  const context = useMemo(
    () => ({ target, account, words, focusNext, reload: () => loadPullRequest(target) }),
    [target, account, words],
  );
  const refresh = () =>
    void loadPullRequest(target).then(() => {
      // The notice or question that held the button can be gone now.
      if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    });
  const openThere = () => void window.electronAPI?.openExternal?.(target.url);
  const session = page && sessionLabel(page);
  return (
    <ReviewContext.Provider value={context}>
      <div className="prr">
        <div className="prr-top">
          <button ref={back} type="button" className="prr-back" onClick={onBack}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to the list
          </button>
          <span className="prr-top-actions">
            {page && session && (
              <button
                type="button"
                className="prr-button"
                title="An agent works on it in a session"
                onClick={() => onSession(page)}
              >
                {session}
              </button>
            )}
            <button type="button" className="prr-button" onClick={openThere}>
              Open on {words.name} <ExternalLink size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="prr-button icon"
              aria-label={`Refresh from ${words.name}`}
              title={
                fetchedAt
                  ? `Updated ${new Date(fetchedAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
                  : "Refresh"
              }
              aria-disabled={loading}
              onClick={refresh}
            >
              <RefreshCw
                size={14}
                aria-hidden="true"
                className={loading || loadingFiles ? "spinning" : undefined}
              />
            </button>
          </span>
        </div>

        <header className="prr-head">
          <h1 ref={heading} tabIndex={-1} dir="auto">
            {page?.status.title || (pr ? itemName(pr) : "Pull request")}
          </h1>
          <p className="prr-meta">
            {page && (
              <span className={`prr-state tone-${pullRequestTone(page.status)}`}>
                {pullRequestHeadline(page.status)}
              </span>
            )}
            {pr && <span>{itemPlace(pr)}</span>}
            {page && (
              <>
                <span>
                  Opened by {page.mine ? "you" : page.author}
                  {page.bot && " (bot)"} · <When at={page.createdAt} />
                </span>
                <Branches page={page} />
                <span className="prr-counts">
                  <span className="add">+{page.additions.toLocaleString()}</span>{" "}
                  <span className="remove">−{page.deletions.toLocaleString()}</span>
                </span>
              </>
            )}
          </p>
          {page && (
            <PullRequestMerge
              status={page.status}
              account={account}
              onMerge={(headSha) =>
                window.electronAPI.mergeReadPullRequest(target, headSha, account)
              }
              onChanged={refresh}
            />
          )}
        </header>

        {problem && (
          <div role="alert" className="prr-notice">
            <span>
              <Sentence>{problem}</Sentence>
            </span>
            <button type="button" className="prr-button" aria-disabled={loading} onClick={refresh}>
              Try again
            </button>
          </div>
        )}
        {newer && (
          <div role="status" className="prr-notice">
            <span>A newer commit is on {words.name}. Your comments are kept.</span>
            <button type="button" className="prr-button" aria-disabled={loading} onClick={refresh}>
              Show it
            </button>
          </div>
        )}
        {!page && !problem && (
          <p role="status" className="work-view-empty">
            Reading this {words.item}…
          </p>
        )}

        {page && (
          <>
            <div className="work-view-tabs prr-tabs" role="group" aria-label="Show">
              {(["discussion", "changes"] as const).map((id) => (
                <button
                  key={id}
                  type="button"
                  className={`work-view-tab${tab === id ? " active" : ""}`}
                  aria-pressed={tab === id}
                  onClick={() => {
                    setReveal(null);
                    setView({ tab: id });
                  }}
                >
                  {id === "discussion" ? "Discussion" : "Changes"}
                  <span className="work-view-tab-count">
                    {id === "discussion"
                      ? page.entries.length + page.leftOut.entries
                      : page.changedFiles.toLocaleString()}
                  </span>
                </button>
              ))}
            </div>
            <LostDrafts comments={lost} files={list} />
            {tab === "discussion" ? (
              <Discussion page={page} onShowThread={showThread} />
            ) : files ? (
              <Changes
                page={page}
                files={files}
                drafts={drafts}
                placed={placed}
                view={view}
                onView={setView}
                reveal={reveal}
              />
            ) : filesProblem ? (
              <div role="alert" className="prr-notice">
                <span>
                  <Sentence>{filesProblem}</Sentence>
                </span>
                <button type="button" className="prr-button" onClick={refresh}>
                  Try again
                </button>
              </div>
            ) : (
              <p role="status" className="work-view-empty">
                Reading the changes…
              </p>
            )}
            <FinishReview
              page={page}
              filesRead={!!files}
              drafts={drafts}
              placed={placed}
              newer={newer}
              onOutdated={() => void loadPullRequest(target, { follow: false })}
              onShowNewer={refresh}
              onShowDraft={showDraft}
            />
          </>
        )}
      </div>
    </ReviewContext.Provider>
  );
}
