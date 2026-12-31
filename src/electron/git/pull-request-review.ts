/**
 * Reads one pull request with the person's own `gh` sign-in, and sends what they wrote about it.
 * What may be sent is decided here from the last answer GitHub gave, never from what a window
 * says: which commit, which lines, which threads. The caller checks whose pull request it is.
 */
import {
  ADD_REPLY,
  ADD_REVIEW,
  MAX_REVIEW_FILES,
  MAX_REVIEW_TEXT,
  PULL_REQUEST_CHECKS_QUERY,
  PULL_REQUEST_PAGE_QUERY,
  PULL_REQUEST_STATE_QUERY,
  PULL_REQUEST_THREAD_QUERY,
  REOPEN_THREAD,
  RESOLVE_THREAD,
  accountIn,
  accountProblem,
  cannotSee,
  nodes,
  pullRequestIn,
  quoteOf,
  readOid,
  readPullRequestFiles,
  readPullRequestPage,
  record,
  reviewProblem,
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
import { visibleText, type PullRequestRef } from "../../shared/pull-request-follow-up";
import { createLogger } from "../utils/logger";
import { activeAccount, ghProblem, type RunGh } from "./pull-request-status";

const logger = createLogger("PullRequestReview");

const ANSWER_MAX_BYTES = 32 * 1024 * 1024;
const FILES_PER_PAGE = 100;
/** Pages of checks after the first one. */
const MORE_CHECK_PAGES = 4;
/** Pull requests whose last answer is kept. */
const MAX_KEPT = 20;
/** GitHub can take a moment to show what it just took. */
const LOOK_AGAIN_MS = 3_000;

interface LastRead {
  id: string;
  page: PullRequestPage;
  threads: ReadonlyMap<string, PullRequestThread>;
  files?: PullRequestFiles;
}

interface Asked {
  answer: Data;
  errors: string[];
  out: Awaited<ReturnType<RunGh>>;
}

/** Whether something arrived at GitHub: undefined when GitHub couldn't be asked. */
type Arrived = boolean | undefined;

interface SentReview {
  review: PullRequestReview;
  /** The person's reviews that were there before. */
  known: ReadonlySet<string>;
}

interface SentReply {
  body: string;
  /** The replies that were there before. */
  known: ReadonlySet<string>;
}

const STATES = { COMMENT: "COMMENTED", APPROVE: "APPROVED", REQUEST_CHANGES: "CHANGES_REQUESTED" };

const PROBLEMS: Record<Exclude<ReturnType<typeof ghProblem>, "not_found">, string> = {
  gh_missing: "Install the GitHub CLI (`gh`), then run `gh auth login` in a terminal.",
  gh_signed_out: "Run `gh auth login` in a terminal, then try again.",
  rate_limited: "GitHub's hourly limit is reached. Try again later.",
  failed: "GitHub didn't answer. Try again.",
};

const fail = (reason: PullRequestFailure["reason"], message: string): PullRequestFailure => ({
  ok: false,
  reason,
  message,
});
const NEWER_COMMIT = fail(
  "newer_commit",
  "A newer commit arrived, so nothing was sent. Your comments are kept.",
);
const REFRESH_FIRST = fail("refused", "Refresh this pull request, then try again.");

const nameOf = (pr: PullRequestRef) => `${pr.owner}/${pr.repo}#${pr.number}`;
const keyOf = (pr: PullRequestRef) => pr.url.toLowerCase();
const numbered = (pr: PullRequestRef) => ({ owner: pr.owner, name: pr.repo, number: pr.number });

export class PullRequestReviewService {
  private readonly last = new Map<string, LastRead>();
  private readonly sending = new Set<string>();
  /** Reviews and replies GitHub may have taken without saying so. */
  private readonly unclearReviews = new Map<string, SentReview>();
  private readonly unclearReplies = new Map<string, SentReply>();

  constructor(
    private readonly deps: {
      run: RunGh;
      now?: () => number;
      wait?: (ms: number) => Promise<void>;
    },
  ) {}

  /** The branch of a pull request that was read. */
  headBranch(pr: PullRequestRef): string | undefined {
    return this.last.get(keyOf(pr))?.page.status.headBranch;
  }

  async read(pr: PullRequestRef): Promise<PullRequestPageResult> {
    const asked = await this.ask(PULL_REQUEST_PAGE_QUERY, numbered(pr));
    await this.addChecks(pr, asked.answer);
    const read = readPullRequestPage(asked.answer, pr, (this.deps.now ?? Date.now)());
    if (!read) return this.problem(pr, "read", asked);
    const key = keyOf(pr);
    const before = this.last.get(key);
    this.last.delete(key);
    this.last.set(key, {
      ...read,
      threads: new Map(threadsOf(read.page).map((thread) => [thread.id, thread])),
      files: before?.files?.headSha === read.page.headSha ? before.files : undefined,
    });
    for (const oldest of this.last.keys()) {
      if (this.last.size <= MAX_KEPT) break;
      this.last.delete(oldest);
    }
    return { ok: true, page: read.page };
  }

  /** The changed files of the commit that is on screen, or of the one that replaced it. */
  async files(pr: PullRequestRef, headSha: string): Promise<PullRequestFilesResult> {
    const key = keyOf(pr);
    let shown = this.last.get(key);
    if (!shown || shown.page.headSha !== headSha) return REFRESH_FIRST;
    let page: PullRequestPage | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const got = await this.readFiles(pr, shown.page);
      if (!got.ok) return got;
      // Without a file that names it, the head must still be the same after reading them.
      let heads = got.heads;
      if (!heads.length) {
        const now = await this.state(pr);
        if (!now.ok) return now;
        heads = [now.headSha];
      }
      if (heads.length === 1 && heads[0] === shown.page.headSha) {
        const files = {
          headSha: shown.page.headSha,
          files: got.files,
          total: Math.max(shown.page.changedFiles, got.files.length),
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
    return fail("newer_commit", "This pull request is changing right now. Refresh in a moment.");
  }

  /**
   * Sends one review, at most once, for exactly the commit the person read, and only as the
   * account they were shown.
   */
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
      const misplaced = review.comments.some(
        ({ path, side, line }) =>
          !shown.files?.files.some(
            (file) =>
              file.path === path && !!file.patch && quoteOf(file.patch, side, line) !== undefined,
          ),
      );
      if (misplaced)
        return fail("refused", "A comment is on a line that isn't in the changes. Refresh first.");

      const now = await this.state(pr, account);
      if (!now.ok) return { ...now, message: `${now.message} Nothing was sent.` };
      const earlier = this.unclearReviews.get(key);
      if (earlier) {
        this.unclearReviews.delete(key);
        if (now.reviews.some((one) => arrivedAs(one, earlier)))
          return JSON.stringify(earlier.review) === JSON.stringify(review)
            ? { ok: true, note: "Your review had arrived already, so it wasn't sent again" }
            : fail(
                "refused",
                "Your review from before did arrive on GitHub. Refresh, then send only what is new.",
              );
      }
      if (now.headSha !== review.headSha) return NEWER_COMMIT;
      const problem = reviewProblem(review, {
        ...shown.page,
        unfinished: now.unfinished,
        status: { ...shown.page.status, state: now.state },
      });
      if (problem) return fail("refused", problem);

      const sent = { review, known: new Set(now.reviews.map((one) => String(one.id))) };
      const result = await this.deliver(pr, "review", {
        send: () =>
          this.ask(ADD_REVIEW, {
            input: {
              pullRequestId: shown.id,
              commitOID: review.headSha,
              event: review.event,
              ...(review.body.trim() ? { body: review.body } : {}),
              ...(review.comments.length
                ? {
                    threads: review.comments.map(({ path, line, side, body: text }) => ({
                      path,
                      line,
                      side,
                      body: text,
                    })),
                  }
                : {}),
            },
          }),
        taken: (data) => record(record(data.addPullRequestReview).pullRequestReview).id,
        arrived: async () => {
          const after = await this.state(pr, account);
          return after.ok ? after.reviews.some((one) => arrivedAs(one, sent)) : undefined;
        },
      });
      if (mayStillArrive(result)) this.unclearReviews.set(key, sent);
      return result;
    });
  }

  /** Sends one reply, only as the account the person was shown. */
  async reply(
    pr: PullRequestRef,
    threadId: string,
    body: string,
    account: string,
  ): Promise<PullRequestSendResult> {
    return this.oneAtATime(`${keyOf(pr)} ${threadId}`, async () => {
      const thread = this.last.get(keyOf(pr))?.threads.get(threadId);
      if (!thread) return REFRESH_FIRST;
      if (!thread.canReply) return fail("refused", "GitHub doesn't let you reply here.");
      if (!body.trim() || body.length > MAX_REVIEW_TEXT)
        return fail("refused", "Write a reply first, of at most 60,000 characters.");
      const earlier = this.unclearReplies.get(threadId);
      const active = await activeAccount(this.deps.run);
      if (active.out.code !== 0) {
        if (earlier?.body === body) return unclear("reply");
        const problem = this.problem(pr, "read the account for", active);
        return { ...problem, message: `${problem.message} Nothing was sent.` };
      }
      const changed = accountProblem(account, active.account);
      if (changed) return fail("account_changed", `${changed} Nothing was sent.`);
      // The page may have been read again since, and then shows a reply that arrived late.
      const known =
        earlier?.body === body ? earlier.known : new Set(thread.notes.map((note) => note.id));
      const arrived = () => this.hasReply(threadId, known, body);
      if (earlier?.body === body) {
        const there = await arrived();
        if (there === undefined) return unclear("reply");
        this.unclearReplies.delete(threadId);
        if (there) return { ok: true, note: "Your reply had arrived already." };
      }
      let waiting = false;
      const result = await this.deliver(pr, "reply", {
        send: () => this.ask(ADD_REPLY, { input: { pullRequestReviewThreadId: threadId, body } }),
        taken: (data) => {
          const comment = record(record(data.addPullRequestReviewThreadReply).comment);
          waiting = comment.state === "PENDING";
          return comment.id;
        },
        arrived,
      });
      if (mayStillArrive(result)) this.unclearReplies.set(threadId, { body, known });
      return result.ok && waiting
        ? {
            ok: true,
            note: "It waits in your unfinished review on GitHub. Send that review there.",
          }
        : result;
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
        return fail("refused", "GitHub doesn't let you change this conversation.");
      return this.deliver(pr, "change", {
        send: () => this.ask(resolved ? RESOLVE_THREAD : REOPEN_THREAD, { input: { threadId } }),
        taken: (data) =>
          record(record(data[resolved ? "resolveReviewThread" : "unresolveReviewThread"]).thread)
            .id,
        arrived: async () => {
          const found = await this.thread(threadId);
          return found && (found.isResolved === true) === resolved;
        },
      });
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

  /**
   * Sends once. When the answer doesn't say whether GitHub took it, looks there before telling the
   * person that it failed: they would send it a second time.
   */
  private async deliver(
    pr: PullRequestRef,
    what: "review" | "reply" | "change",
    steps: {
      send: () => Promise<Asked>;
      taken: (data: Data) => unknown;
      arrived: () => Promise<Arrived>;
    },
  ): Promise<PullRequestSendResult> {
    const asked = await steps.send();
    if (steps.taken(record(asked.answer.data))) return { ok: true };
    const reason = ghProblem(asked.out);
    logger.warn(`GitHub didn't confirm a ${what} on ${nameOf(pr)} (exit ${asked.out.code}).`);
    if (reason === "gh_missing" || reason === "gh_signed_out" || reason === "rate_limited")
      return fail(reason, `${PROBLEMS[reason]} Nothing was sent.`);
    if (asked.errors.length && !asked.errors.some((error) => /went wrong|timed? ?out/i.test(error)))
      return fail("refused", `GitHub refused it: ${asked.errors[0]}`);
    const wait =
      this.deps.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
    let there = await steps.arrived();
    if (!there) {
      await wait(LOOK_AGAIN_MS);
      there = await steps.arrived();
    }
    if (there) return { ok: true };
    return there === undefined
      ? unclear(what)
      : fail("failed", `GitHub didn't take the ${what}. Nothing was sent; try again.`);
  }

  private async hasReply(
    threadId: string,
    known: ReadonlySet<string>,
    body: string,
  ): Promise<Arrived> {
    const found = await this.thread(threadId);
    return (
      found &&
      nodes(found.comments).some(
        (note) =>
          note.viewerDidAuthor === true && !known.has(String(note.id)) && sameText(note.body, body),
      )
    );
  }

  private async thread(id: string): Promise<Data | undefined> {
    const { answer } = await this.ask(PULL_REQUEST_THREAD_QUERY, { id });
    const node = record(answer.data).node;
    return node ? record(node) : undefined;
  }

  /** What of a pull request can have changed since it was read, also who `shownAs` is now. */
  private async state(pr: PullRequestRef, shownAs?: string) {
    const asked = await this.ask(PULL_REQUEST_STATE_QUERY, numbered(pr));
    // Before anything else: another account may not even see the pull request.
    const active = accountIn(asked.answer);
    const found = pullRequestIn(asked.answer);
    if (shownAs !== undefined && (active || found)) {
      const changed = accountProblem(shownAs, active);
      if (changed) return fail("account_changed", changed);
    }
    const headSha = readOid(found?.headRefOid);
    if (!found || !headSha) return this.problem(pr, "read", asked);
    return {
      ok: true as const,
      headSha,
      state:
        found.state === "MERGED"
          ? ("merged" as const)
          : found.state === "CLOSED"
            ? ("closed" as const)
            : ("open" as const),
      unfinished: Number(record(found.unfinished).totalCount) > 0,
      reviews: nodes(found.reviews),
    };
  }

  private async readFiles(
    pr: PullRequestRef,
    page: PullRequestPage,
  ): Promise<
    ({ ok: true } & NonNullable<ReturnType<typeof readPullRequestFiles>>) | PullRequestFailure
  > {
    const wanted = Math.min(MAX_REVIEW_FILES, Math.max(1, page.changedFiles));
    const answers = await Promise.all(
      Array.from({ length: Math.ceil(wanted / FILES_PER_PAGE) }, async (_, index) => {
        const out = await this.deps.run(
          [
            "api",
            "--hostname",
            "github.com",
            `repos/${pr.owner}/${pr.repo}/pulls/${pr.number}/files?per_page=${FILES_PER_PAGE}&page=${index + 1}`,
          ],
          { maxBuffer: ANSWER_MAX_BYTES },
        );
        return { out, page: out.code === 0 ? parse(out.stdout) : undefined };
      }),
    );
    const read = readPullRequestFiles(answers.map((answer) => answer.page));
    if (read) return { ok: true, ...read };
    const failed = answers.find((answer) => !Array.isArray(answer.page))!;
    return this.problem(pr, "read the files of", { out: failed.out }, page.account);
  }

  /** Adds the checks after the first hundred, so a failing one can't hide there. */
  private async addChecks(pr: PullRequestRef, answer: Data): Promise<void> {
    const contextsIn = (value: unknown) =>
      record(record(record(pullRequestIn(value)).statusCheckRollup).contexts);
    const all = contextsIn(answer);
    let next = record(all.pageInfo);
    for (let page = 0; page < MORE_CHECK_PAGES && next.hasNextPage === true; page++) {
      const more = contextsIn(
        (await this.ask(PULL_REQUEST_CHECKS_QUERY, { ...numbered(pr), after: next.endCursor }))
          .answer,
      );
      const found = nodes(more);
      if (!found.length) return;
      all.nodes = [...nodes(all), ...found];
      next = record(more.pageInfo);
    }
  }

  private async ask(query: string, variables: Data): Promise<Asked> {
    const out = await this.deps.run(
      ["api", "graphql", "--hostname", "github.com", "--input", "-"],
      { input: JSON.stringify({ query, variables }), maxBuffer: ANSWER_MAX_BYTES },
    );
    // `gh` also fails when only a part was refused. The rest still counts.
    const answer = record(parse(out.stdout));
    const errors = Array.isArray(answer.errors)
      ? answer.errors.map((error) => visibleText(record(error).message, 200)).filter(Boolean)
      : [];
    return { answer, errors, out };
  }

  private problem(
    pr: PullRequestRef,
    what: string,
    { out, answer }: Pick<Asked, "out"> & Partial<Asked>,
    account = accountIn(answer),
  ) {
    const reason = ghProblem(out);
    logger.warn(`Couldn't ${what} ${nameOf(pr)} (exit ${out.code}).`);
    return fail(reason, reason === "not_found" ? cannotSee(account) : PROBLEMS[reason]);
  }
}

function parse(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

const unclear = (what: string) =>
  fail(
    "unclear",
    `GitHub didn't answer, so CoWork OS can't tell whether your ${what} arrived. Look on GitHub before you send it again.`,
  );

/** GitHub can still take what it was sent after it was looked for, so the next try looks again. */
const mayStillArrive = (result: PullRequestSendResult) =>
  !result.ok && (result.reason === "unclear" || result.reason === "failed");

const sameText = (a: unknown, b: string) =>
  typeof a === "string" && a.replace(/\r\n/g, "\n").trim() === b.replace(/\r\n/g, "\n").trim();

/**
 * Whether a review on GitHub is the one that was sent: new, the person's, and with the same words.
 * A reply to a conversation is a review of its own there, so the words must be compared.
 */
function arrivedAs(found: Data, { review, known }: SentReview): boolean {
  return (
    found.viewerDidAuthor === true &&
    !known.has(String(found.id)) &&
    found.state === STATES[review.event] &&
    record(found.commit).oid === review.headSha &&
    record(found.comments).totalCount === review.comments.length &&
    sameText(found.body, review.body) &&
    nodes(found.comments).every((first) =>
      review.comments.some((comment) => sameText(first.body, comment.body)),
    )
  );
}
