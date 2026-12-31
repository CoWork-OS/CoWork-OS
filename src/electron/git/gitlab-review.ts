/**
 * Reads one merge request with the person's own `glab` sign-in, and sends what they wrote about
 * it, by the same rules as PullRequestReviewService: once, for the commit they read, only as the
 * account they were shown. GitLab takes a review in steps: line comments first become drafts that
 * only the person sees, and one request then publishes them together. When a step fails, the
 * drafts made here are taken back.
 */
import {
  MERGE_REQUEST_STATE_QUERY,
  gitLabAccountIn,
  gitLabPosition,
  mergeRequestIn,
  readMergeRequestFiles,
} from "../../shared/gitlab-merge-request";
import type { PullRequestRef } from "../../shared/pull-request-follow-up";
import {
  MAX_REVIEW_FILES,
  MAX_REVIEW_TEXT,
  accountProblem,
  nodes,
  readOid,
  record,
  reviewProblem,
  text,
  threadsOf,
  type Data,
  type PullRequestFailure,
  type PullRequestFiles,
  type PullRequestFilesResult,
  type PullRequestPage,
  type PullRequestPageResult,
  type PullRequestReview,
  type PullRequestSendResult,
  type PullRequestThread,
} from "../../shared/pull-request-review";
import { createLogger } from "../utils/logger";
import {
  GITLAB_PROBLEMS,
  askGitLab,
  callMergeRequest,
  gitLabFailure,
  glabProblem,
  named,
  readMergeRequest,
  type GitLabAnswer,
} from "./gitlab";
import type { RunHostCli } from "./host-cli";

const logger = createLogger("GitLabReview");

const FILES_PER_PAGE = 100;
/** Merge requests whose last answer is kept. */
const MAX_KEPT = 20;
/** GitLab can take a moment to show what it just took. */
const LOOK_AGAIN_MS = 3_000;

interface LastRead {
  page: PullRequestPage;
  threads: ReadonlyMap<string, PullRequestThread>;
  files?: PullRequestFiles;
}

interface State {
  ok: true;
  account: string;
  headSha: string;
  refs: { baseSha: string; startSha: string; headSha: string };
  state: "open" | "merged" | "closed";
  approved: boolean;
  requestedChanges: boolean;
  /** The person's own notes, by id. */
  notes: ReadonlyMap<string, string>;
}

/** Something GitLab may have taken without saying so. */
interface Sent {
  review?: PullRequestReview;
  /** The texts it had. */
  texts: string[];
  /** The person's notes that were there before. */
  known: ReadonlySet<string>;
}

const fail = (reason: PullRequestFailure["reason"], message: string): PullRequestFailure => ({
  ok: false,
  reason,
  message,
});
const NEWER_COMMIT = fail(
  "newer_commit",
  "A newer commit arrived, so nothing was sent. Your comments are kept.",
);
const REFRESH_FIRST = fail("refused", "Refresh this merge request, then try again.");
const unclear = (what: string) =>
  fail(
    "unclear",
    `GitLab didn't answer, so CoWork OS can't tell whether your ${what} arrived. Look on GitLab before you send it again.`,
  );

const keyOf = (pr: PullRequestRef) => pr.url.toLowerCase();
const plain = (value: string) => value.replace(/\r\n/g, "\n").trim();

/** Which of the texts are not among the person's new notes. */
function missingFrom(state: State, { texts, known }: Sent): string[] {
  const found = [...state.notes].filter(([id]) => !known.has(id)).map(([, body]) => plain(body));
  return texts.filter((one) => {
    const at = found.indexOf(plain(one));
    if (at >= 0) found.splice(at, 1);
    return at < 0;
  });
}

/** GitLab said no, rather than nothing. */
const saidNo = ({ ok, message, out }: GitLabAnswer) =>
  !ok &&
  !out.missing &&
  message !== "" &&
  !/\b(?:500|502|503|504)\b/.test(`${message} ${out.stderr}`);

export class GitLabReviewService {
  private readonly last = new Map<string, LastRead>();
  private readonly sending = new Set<string>();
  private readonly unclearReviews = new Map<string, Sent>();
  private readonly unclearReplies = new Map<string, Sent>();

  constructor(
    private readonly deps: {
      run: RunHostCli;
      now?: () => number;
      wait?: (ms: number) => Promise<void>;
    },
  ) {}

  /** The branch of a merge request that was read. */
  headBranch(pr: PullRequestRef): string | undefined {
    return this.last.get(keyOf(pr))?.page.status.headBranch;
  }

  async read(pr: PullRequestRef): Promise<PullRequestPageResult> {
    const read = await readMergeRequest(this.deps.run, pr, this.deps.now ?? Date.now, true);
    if (!read.ok) return read;
    const key = keyOf(pr);
    const before = this.last.get(key);
    this.last.delete(key);
    this.last.set(key, {
      page: read.page,
      threads: new Map(threadsOf(read.page).map((thread) => [thread.id, thread])),
      files: before?.files?.headSha === read.page.headSha ? before.files : undefined,
    });
    for (const oldest of this.last.keys()) {
      if (this.last.size <= MAX_KEPT) break;
      this.last.delete(oldest);
    }
    return read;
  }

  /** The changed files of the commit that is on screen, or of the one that replaced it. */
  async files(pr: PullRequestRef, headSha: string): Promise<PullRequestFilesResult> {
    const key = keyOf(pr);
    let shown = this.last.get(key);
    if (!shown || shown.page.headSha !== headSha) return REFRESH_FIRST;
    let page: PullRequestPage | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const wanted = Math.min(MAX_REVIEW_FILES, Math.max(1, shown.page.changedFiles));
      const answers = await Promise.all(
        Array.from({ length: Math.ceil(wanted / FILES_PER_PAGE) }, (_, index) =>
          this.call(pr, "GET", `/diffs?per_page=${FILES_PER_PAGE}&page=${index + 1}`),
        ),
      );
      const read = readMergeRequestFiles(answers.map(({ ok, data }) => (ok ? data : undefined)));
      if (!read)
        return gitLabFailure(
          pr,
          answers.find(({ ok, data }) => !ok || !data)!,
        );
      // The files don't say which commit they are from, so it must still be the same one.
      const now = await this.state(pr);
      if (!now.ok) return now;
      if (now.headSha === shown.page.headSha) {
        const files = {
          headSha: now.headSha,
          files: read,
          total: Math.max(shown.page.changedFiles, read.length),
        };
        // The page may have been read again meanwhile.
        const latest = this.last.get(key);
        if (latest?.page.headSha === files.headSha) latest.files = files;
        return { ok: true, files, ...(page ? { page } : {}) };
      }
      const again = await this.read(pr);
      if (!again.ok) return again;
      page = again.page;
      shown = this.last.get(key)!;
    }
    return fail("newer_commit", "This merge request is changing right now. Refresh in a moment.");
  }

  async submit(
    pr: PullRequestRef,
    review: PullRequestReview,
    account: string,
  ): Promise<PullRequestSendResult> {
    const key = keyOf(pr);
    return this.oneAtATime(`${key} review`, async () => {
      const shown = this.last.get(key);
      if (!shown) return REFRESH_FIRST;
      if (shown.page.headSha !== review.headSha) return NEWER_COMMIT;
      const now = await this.state(pr, account);
      if (!now.ok) return { ...now, message: `${now.message} Nothing was sent.` };
      const earlier = this.unclearReviews.get(key);
      if (earlier) {
        this.unclearReviews.delete(key);
        if (reviewArrived(now, earlier))
          return JSON.stringify(earlier.review) === JSON.stringify(review)
            ? { ok: true, note: "Your review had arrived already, so it wasn't sent again" }
            : fail(
                "refused",
                "Your review from before did arrive on GitLab. Refresh, then send only what is new.",
              );
      }
      if (now.headSha !== review.headSha) return NEWER_COMMIT;
      const positions = review.comments.map((comment) =>
        gitLabPosition(
          shown.files?.files.find((file) => file.path === comment.path),
          comment,
          now.refs,
        ),
      );
      if (positions.some((position) => !position))
        return fail("refused", "A comment is on a line that isn't in the changes. Refresh first.");
      const waiting = await this.drafts(pr);
      if (!waiting) return fail("failed", `${GITLAB_PROBLEMS.failed} Nothing was sent.`);
      const problem = reviewProblem(review, {
        ...shown.page,
        unfinished: waiting.length > 0,
        status: { ...shown.page.status, state: now.state },
      });
      if (problem) return fail("refused", problem);
      return this.deliver(pr, review, now, positions as Data[]);
    });
  }

  private async deliver(
    pr: PullRequestRef,
    review: PullRequestReview,
    before: State,
    positions: Data[],
  ): Promise<PullRequestSendResult> {
    const { event, body, comments } = review;
    const sent: Sent = {
      review,
      texts: [...(body.trim() ? [body] : []), ...comments.map((comment) => comment.body)],
      known: new Set(before.notes.keys()),
    };
    const ids: number[] = [];
    for (const [index, comment] of comments.entries()) {
      const made = await this.call(pr, "POST", "/draft_notes", {
        note: comment.body,
        position: positions[index],
      });
      const id = Number(record(made.data).id);
      if (made.ok && Number.isSafeInteger(id)) ids.push(id);
      else return this.takeBack(pr, comments, made);
    }

    // First, because GitLab compares the commit here, and nobody has seen anything yet.
    let approved = false;
    if (event === "APPROVE" && !before.approved) {
      const answer = await this.call(pr, "POST", "/approve", { sha: review.headSha });
      if (!answer.ok) {
        const refused = saidNo(answer);
        const now = refused ? undefined : await this.lookAgain(pr);
        if (!refused && !now) {
          // The approval may be there. Its comments aren't: they were never published.
          await this.takeBack(pr, comments, answer);
          return unclear("approval");
        }
        if (!now?.approved) {
          // Not eligible, for example. The bare number says nothing to the person.
          const message = /^40[13]\b/.test(answer.message)
            ? `${before.account} may not approve this merge request`
            : answer.message;
          const failed = await this.takeBack(pr, comments, { ...answer, message });
          return !failed.ok && /HEAD of source branch|diff changed/i.test(answer.message)
            ? { ...failed, reason: "newer_commit" }
            : failed;
        }
      }
      approved = true;
    }
    if (!sent.texts.length) return { ok: true };

    const published = await this.call(pr, "POST", "/draft_notes/bulk_publish", {
      // Only these: a draft begun on GitLab meanwhile stays the person's.
      ids,
      ...(body.trim() ? { note: body } : {}),
      ...(event === "APPROVE"
        ? {}
        : { reviewer_state: event === "REQUEST_CHANGES" ? "requested_changes" : "reviewed" }),
    });
    const now = await this.lookAgain(pr, (state) => reviewArrived(state, sent));
    if (now && reviewArrived(now, sent)) return { ok: true };
    const missing = now && missingFrom(now, sent);
    const did = approved ? "You approved it. " : "";
    if (now && missing!.length === sent.texts.length && !published.ok) {
      const failed = await this.takeBack(pr, comments, published);
      if (failed.ok) return failed;
      if (failed.reason !== "refused") this.unclearReviews.set(keyOf(pr), sent);
      return approved
        ? {
            ...failed,
            message: `You approved it, but your comments didn't arrive. ${failed.message}`,
          }
        : failed;
    }
    if (!now) {
      this.unclearReviews.set(keyOf(pr), sent);
      const result = unclear("review");
      return { ...result, message: `${did}${result.message}` };
    }
    // Publishing says "done" also when GitLab left something out.
    logger.warn(`GitLab published a review of ${keyOf(pr)} only in part.`);
    return {
      ok: true,
      note: missing!.length
        ? `${did}GitLab took your review, but doesn't show ${missing!.length === 1 ? "one comment" : `${missing!.length} comments`} yet. Look there`
        : "Your comments are on GitLab, but it didn't take your request for changes",
    };
  }

  /** Says why nothing was sent, once the drafts made for it are gone. */
  private async takeBack(
    pr: PullRequestRef,
    comments: PullRequestReview["comments"],
    answer: GitLabAnswer,
  ): Promise<PullRequestSendResult> {
    let left = 0;
    if (comments.length) {
      const drafts = await this.drafts(pr);
      const mine = drafts?.filter((draft) =>
        comments.some((comment) => plain(comment.body) === plain(text(draft.note))),
      );
      const gone = await Promise.all(
        (mine ?? []).map((draft) => this.call(pr, "DELETE", `/draft_notes/${Number(draft.id)}`)),
      );
      left = mine ? gone.filter((one) => !one.ok).length : 1;
    }
    const after = left
      ? "Some comments are still an unfinished review on GitLab: discard it there before you try again."
      : "Nothing was sent.";
    if (saidNo(answer)) return fail("refused", `GitLab refused it: ${answer.message}. ${after}`);
    const reason = glabProblem(answer.out);
    return fail(
      reason === "not_found" ? "failed" : reason,
      `${reason === "not_found" ? GITLAB_PROBLEMS.failed : GITLAB_PROBLEMS[reason]} ${after}`,
    );
  }

  /** Sends one reply, only as the account the person was shown. */
  async reply(
    pr: PullRequestRef,
    threadId: string,
    body: string,
    account: string,
  ): Promise<PullRequestSendResult> {
    const what = `${keyOf(pr)} ${threadId}`;
    return this.oneAtATime(what, async () => {
      const thread = this.last.get(keyOf(pr))?.threads.get(threadId);
      if (!thread) return REFRESH_FIRST;
      if (!thread.canReply) return fail("refused", "GitLab doesn't let you reply here.");
      if (!body.trim() || body.length > MAX_REVIEW_TEXT)
        return fail("refused", "Write a reply first, of at most 60,000 characters.");
      const before = await this.state(pr, account);
      const earlier = this.unclearReplies.get(what);
      const again = earlier?.texts[0] === body ? earlier : undefined;
      if (!before.ok)
        return again && before.reason !== "account_changed"
          ? unclear("reply")
          : { ...before, message: `${before.message} Nothing was sent.` };
      if (again) {
        this.unclearReplies.delete(what);
        if (!missingFrom(before, again).length)
          return { ok: true, note: "Your reply had arrived already." };
      }
      const sent: Sent = { texts: [body], known: new Set(before.notes.keys()) };
      const answer = await this.call(pr, "POST", `/discussions/${threadId}/notes`, { body });
      if (answer.ok) return { ok: true };
      if (saidNo(answer)) return fail("refused", `GitLab refused it: ${answer.message}.`);
      const now = await this.lookAgain(pr, (state) => !missingFrom(state, sent).length);
      if (now && !missingFrom(now, sent).length) return { ok: true };
      this.unclearReplies.set(what, sent);
      return now
        ? fail("failed", "GitLab didn't take the reply. Nothing was sent; try again.")
        : unclear("reply");
    });
  }

  async resolve(
    pr: PullRequestRef,
    threadId: string,
    resolved: boolean,
  ): Promise<PullRequestSendResult> {
    return this.oneAtATime(`${keyOf(pr)} ${threadId}`, async () => {
      const thread = this.last.get(keyOf(pr))?.threads.get(threadId);
      if (!thread) return REFRESH_FIRST;
      if (!(resolved ? thread.canResolve : thread.canReopen))
        return fail("refused", "GitLab doesn't let you change this conversation.");
      const answer = await this.call(pr, "PUT", `/discussions/${threadId}`, { resolved });
      if (answer.ok) return { ok: true };
      if (saidNo(answer)) return fail("refused", `GitLab refused it: ${answer.message}.`);
      const read = await this.read(pr);
      if (!read.ok) return unclear("change");
      return this.last.get(keyOf(pr))?.threads.get(threadId)?.resolved === resolved
        ? { ok: true }
        : fail("failed", "GitLab didn't take the change. Try again.");
    });
  }

  private async oneAtATime(
    what: string,
    send: () => Promise<PullRequestSendResult>,
  ): Promise<PullRequestSendResult> {
    if (this.sending.has(what)) return fail("refused", "This is already on its way.");
    this.sending.add(what);
    try {
      return await send();
    } finally {
      this.sending.delete(what);
    }
  }

  private call(
    pr: PullRequestRef,
    method: "GET" | "POST" | "PUT" | "DELETE",
    at: string,
    body?: Data,
  ): Promise<GitLabAnswer> {
    return callMergeRequest(this.deps.run, pr, method, at, body);
  }

  /** The person's unsent comments on GitLab; undefined when it can't be asked. */
  private async drafts(pr: PullRequestRef): Promise<Data[] | undefined> {
    const { ok, data } = await this.call(pr, "GET", "/draft_notes?per_page=100");
    return ok && Array.isArray(data) ? data.map(record) : undefined;
  }

  /** The state now or, unless that is the one looked for, a moment later. */
  private async lookAgain(
    pr: PullRequestRef,
    done: (state: State) => boolean = (state) => state.approved,
  ): Promise<State | undefined> {
    const first = await this.state(pr);
    if (first.ok && done(first)) return first;
    await (this.deps.wait ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms))))(
      LOOK_AGAIN_MS,
    );
    const second = await this.state(pr);
    return second.ok ? second : undefined;
  }

  /** What of a merge request can have changed since it was read, also who `shownAs` is now. */
  private async state(pr: PullRequestRef, shownAs?: string): Promise<State | PullRequestFailure> {
    const answer = await askGitLab(this.deps.run, MERGE_REQUEST_STATE_QUERY, named(pr));
    const account = gitLabAccountIn(answer.data);
    // Before anything else: another account may not even see the merge request.
    if (shownAs !== undefined && account) {
      const changed = accountProblem(shownAs, account, pr);
      if (changed) return fail("account_changed", changed);
    }
    const mr = mergeRequestIn(answer.data);
    const headSha = readOid(mr?.diffHeadSha);
    const refs = record(mr?.diffRefs);
    const baseSha = readOid(refs.baseSha);
    const startSha = readOid(refs.startSha);
    if (!mr || !account || !headSha || !baseSha || !startSha) return gitLabFailure(pr, answer);
    const isMe = (user: unknown) => record(user).username === account;
    return {
      ok: true,
      account,
      headSha,
      refs: { baseSha, startSha, headSha },
      state: mr.state === "merged" || mr.state === "closed" ? mr.state : "open",
      approved: nodes(mr.approvedBy).some(isMe),
      requestedChanges: nodes(mr.reviewers).some(
        (one) =>
          isMe(one) && record(one.mergeRequestInteraction).reviewState === "REQUESTED_CHANGES",
      ),
      notes: new Map(
        nodes(mr.notes)
          .filter((note) => isMe(note.author))
          .map((note) => [text(note.id), text(note.body)]),
      ),
    };
  }
}

function reviewArrived(state: State, sent: Sent): boolean {
  return (
    !missingFrom(state, sent).length &&
    (sent.review?.event !== "REQUEST_CHANGES" || state.requestedChanges) &&
    (sent.review?.event !== "APPROVE" || state.approved)
  );
}
