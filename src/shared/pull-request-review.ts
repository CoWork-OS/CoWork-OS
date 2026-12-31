/**
 * Reading and reviewing one pull request inside the app: what GitHub answers, turned into what the
 * page shows, and the rules for what may be sent back. Pure functions only: shared by the main
 * process and the renderer.
 */
import { hostWords, type OnHost } from "./code-host";
import {
  summarizePullRequest,
  visibleText,
  type PullRequestRef,
  type PullRequestStatus,
} from "./pull-request-follow-up";
import { changedLines } from "./review-patch";

export const PULL_REQUEST_REVIEW_CHANNELS = {
  READ: "pull-request-review:read",
  FILES: "pull-request-review:files",
  SUBMIT: "pull-request-review:submit",
  REPLY: "pull-request-review:reply",
  RESOLVE: "pull-request-review:resolve",
  MERGE: "pull-request-review:merge",
} as const;

/** GitHub gives files a hundred at a time. The rest is one click away. */
export const MAX_REVIEW_FILES = 300;
export const MAX_REVIEW_COMMENTS = 100;
/** GitHub takes 65,536 characters. */
export const MAX_REVIEW_TEXT = 60_000;
/** Comments, reviews and threads read, the newest ones. */
const LISTED = 100;
const LISTED_REPLIES = 50;
const EXCERPT_LINES = 4;

export type PatchSide = "LEFT" | "RIGHT";
export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES";

/** Which pull request to read. The task is the session it was opened from, if any. */
export interface PullRequestTarget {
  url: string;
  taskId?: string;
}

/** Written by anyone on GitHub: shown, never put in a message to the agent. */
export interface PullRequestNote {
  id: string;
  author: string;
  bot?: boolean;
  mine?: boolean;
  at: number;
  body: string;
  url?: string;
  /** Somebody hid it on GitHub, for example as spam. */
  hidden?: boolean;
}

export interface PullRequestThread {
  id: string;
  /** "" for a conversation that belongs to no file. Only GitLab has those. */
  path: string;
  /** Absent when the line is gone, and for a comment on the whole file. */
  line?: number;
  side: PatchSide;
  resolved: boolean;
  outdated: boolean;
  canReply: boolean;
  canResolve: boolean;
  canReopen: boolean;
  /** The lines it was written about, as a patch without its header. */
  excerpt: string;
  notes: PullRequestNote[];
  /** Earlier replies that were not read. */
  leftOut: number;
  at: number;
}

export type ReviewOutcome = "commented" | "approved" | "changes_requested" | "dismissed";

export type PullRequestEntry =
  | { kind: "comment"; id: string; at: number; note: PullRequestNote }
  | { kind: "review"; id: string; at: number; outcome: ReviewOutcome; note: PullRequestNote }
  | { kind: "thread"; id: string; at: number; thread: PullRequestThread };

export interface PullRequestCheck {
  name: string;
  outcome: "failed" | "cancelled" | "pending" | "passed";
  url?: string;
}

export interface PullRequestPage {
  status: PullRequestStatus;
  /** The commit everything here belongs to. */
  headSha: string;
  body: string;
  author: string;
  bot?: boolean;
  /** The GitHub account that read it, and that anything sent from here goes out as. */
  account: string;
  /** The person opened it. GitHub then takes only comments from them. */
  mine: boolean;
  createdAt: number;
  /** Set when the branch is in somebody's own copy of the repository. */
  headOwner?: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  /** Failing first. */
  checks: PullRequestCheck[];
  /** Oldest first. */
  entries: PullRequestEntry[];
  /** How many older ones GitHub has that were not read. */
  leftOut: { checks: number; entries: number };
  /** A review the person began on GitHub and hasn't sent. GitHub takes no second one. */
  unfinished: boolean;
}

export interface PullRequestFile {
  path: string;
  /** Its name before a rename. */
  before?: string;
  status: "added" | "removed" | "renamed" | "copied" | "modified";
  additions: number;
  deletions: number;
  /** Absent for a binary file and one that GitHub finds too large. */
  patch?: string;
  /** Lines in `patch`. */
  lines: number;
}

export interface PullRequestFiles {
  headSha: string;
  files: PullRequestFile[];
  /** All files of the pull request, also the ones not read. */
  total: number;
}

export type PullRequestProblem =
  | "gh_missing"
  | "gh_signed_out"
  | "not_found"
  | "rate_limited"
  | "failed"
  /** It has a newer commit than the one shown. */
  | "newer_commit"
  /** Another GitHub account is active than the one shown. */
  | "account_changed"
  /** GitHub or a rule here said no. Nothing was sent, or nothing was taken. */
  | "refused"
  /** Nobody knows yet whether GitHub took it. */
  | "unclear";

export interface PullRequestFailure {
  ok: false;
  reason: PullRequestProblem;
  /** Full sentences for the person. Commands are in backticks. */
  message: string;
}
export type PullRequestPageResult = { ok: true; page: PullRequestPage } | PullRequestFailure;
export type PullRequestFilesResult =
  /** `page` is there when a newer commit arrived meanwhile and the page was read again. */
  { ok: true; files: PullRequestFiles; page?: PullRequestPage } | PullRequestFailure;
export type PullRequestSendResult = { ok: true; note?: string } | PullRequestFailure;

export interface ReviewComment {
  path: string;
  line: number;
  side: PatchSide;
  body: string;
}

export interface PullRequestReview {
  headSha: string;
  event: ReviewEvent;
  body: string;
  comments: ReviewComment[];
}

const CHECK_FIELDS = `totalCount pageInfo{hasNextPage endCursor} nodes{__typename
  ...on CheckRun{name status conclusion detailsUrl url checkSuite{workflowRun{workflow{name}}}}
  ...on StatusContext{context state targetUrl}}`;
const VARIABLES = "$owner:String!,$name:String!,$number:Int!";
const PULL_REQUEST =
  "viewer{login} repository(owner:$owner,name:$name){pullRequest(number:$number)";
const AUTHOR = "author{login __typename}";

export const PULL_REQUEST_PAGE_QUERY = `query(${VARIABLES}){${PULL_REQUEST}{
  id number url title body state isDraft createdAt viewerDidAuthor isCrossRepository ${AUTHOR}
  headRepositoryOwner{login} headRefName headRefOid baseRefName baseRefOid
  additions deletions changedFiles mergeable mergeStateStatus reviewDecision mergeCommit{oid}
  statusCheckRollup{contexts(first:100){${CHECK_FIELDS}}}
  comments(last:${LISTED}){totalCount nodes{
    id body createdAt url isMinimized viewerDidAuthor authorAssociation ${AUTHOR}}}
  reviews(last:${LISTED}){totalCount nodes{
    id body state createdAt submittedAt url isMinimized viewerDidAuthor authorAssociation ${AUTHOR}}}
  unfinished:reviews(first:1,states:[PENDING]){totalCount}
  reviewThreads(last:${LISTED}){totalCount nodes{
    id path line diffSide isResolved isOutdated viewerCanReply viewerCanResolve viewerCanUnresolve
    first:comments(first:1){nodes{diffHunk}}
    comments(last:${LISTED_REPLIES}){totalCount nodes{
      id body state createdAt url isMinimized viewerDidAuthor ${AUTHOR}}}}}
}}}`;

/** The checks after the first hundred, one page at a time. */
export const PULL_REQUEST_CHECKS_QUERY = `query(${VARIABLES},$after:String!){${PULL_REQUEST}{
  statusCheckRollup{contexts(first:100,after:$after){${CHECK_FIELDS}}}
}}}`;

/** What can change under a review while it is written. */
export const PULL_REQUEST_STATE_QUERY = `query(${VARIABLES}){${PULL_REQUEST}{
  id state headRefOid viewerDidAuthor
  unfinished:reviews(first:1,states:[PENDING]){totalCount}
  reviews(last:30){nodes{id state body viewerDidAuthor commit{oid}
    comments(first:1){totalCount nodes{body}}}}
}}}`;

export const PULL_REQUEST_THREAD_QUERY = `query($id:ID!){node(id:$id){...on PullRequestReviewThread{
  isResolved comments(last:30){nodes{id body viewerDidAuthor}}
}}}`;

export const ADD_REVIEW = `mutation($input:AddPullRequestReviewInput!){
  addPullRequestReview(input:$input){pullRequestReview{id}}
}`;
export const ADD_REPLY = `mutation($input:AddPullRequestReviewThreadReplyInput!){
  addPullRequestReviewThreadReply(input:$input){comment{id state}}
}`;
export const RESOLVE_THREAD = `mutation($input:ResolveReviewThreadInput!){
  resolveReviewThread(input:$input){thread{id}}
}`;
export const REOPEN_THREAD = `mutation($input:UnresolveReviewThreadInput!){
  unresolveReviewThread(input:$input){thread{id}}
}`;

export type Data = Record<string, unknown>;
export const record = (value: unknown): Data =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
export const nodes = (value: unknown): Data[] => {
  const list = record(value).nodes;
  return Array.isArray(list) ? list.map(record) : [];
};
export const count = (value: unknown): number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : 0;
export const time = (value: unknown): number => Date.parse(visibleText(value, 40)) || 0;
export const text = (value: unknown): string => (typeof value === "string" ? value : "");
const notRead = (value: unknown): number =>
  Math.max(0, count(record(value).totalCount) - nodes(value).length);

export const readOid = (value: unknown): string | undefined =>
  typeof value === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(value) ? value : undefined;

/** A web address, or nothing. Anything else on GitHub's page is not a link here. */
export function webAddress(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 4000) return undefined;
  try {
    const { protocol, href } = new URL(value);
    return protocol === "https:" || protocol === "http:" ? href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Code as it is stored. Characters that change the reading direction, or that break a line where
 * the file has none, can make a line look like another one; they are spelled out instead.
 */
export function visibleCode(value: string): string {
  return value.replace(
    /[\p{Bidi_Control}\p{Zl}\p{Zp}]/gu,
    (char) => `[U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`,
  );
}

function readNote(node: Data): PullRequestNote {
  const author = record(node.author);
  const url = webAddress(node.url);
  return {
    id: text(node.id),
    // GitHub shows a deleted account under this name.
    author: visibleText(author.login, 100) || "ghost",
    ...(author.__typename === "Bot" ? { bot: true } : {}),
    ...(node.viewerDidAuthor === true ? { mine: true } : {}),
    at: time(node.submittedAt ?? node.createdAt),
    body: text(node.body),
    ...(url ? { url } : {}),
    ...(node.isMinimized === true ? { hidden: true } : {}),
  };
}

function readThread(node: Data): PullRequestThread | null {
  // What the person wrote in a review they haven't sent is nobody's business yet.
  const notes = nodes(node.comments)
    .filter((note) => note.state !== "PENDING")
    .map(readNote);
  const id = text(node.id);
  const path = text(node.path);
  if (!id || !path || notes.length === 0) return null;
  const line = count(node.line);
  return {
    id,
    path,
    ...(line ? { line } : {}),
    side: node.diffSide === "LEFT" ? "LEFT" : "RIGHT",
    resolved: node.isResolved === true,
    outdated: node.isOutdated === true,
    canReply: node.viewerCanReply === true,
    canResolve: node.viewerCanResolve === true,
    canReopen: node.viewerCanUnresolve === true,
    excerpt: excerptOf(text(nodes(node.first)[0]?.diffHunk)),
    notes,
    leftOut: notRead(node.comments),
    at: notes[0].at,
  };
}

/** The last lines of a hunk, with a header that numbers them. */
const excerptOf = (hunk: string): string => excerptOfLines(changedLines(hunk));

export function excerptOfLines(lines: readonly PatchLine[]): string {
  const shown = lines.filter(({ tone }) => tone !== "hunk" && tone !== "info");
  const kept = shown.slice(-EXCERPT_LINES);
  if (kept.length === 0) return "";
  const start = (side: "before" | "after") => kept.find((line) => line[side])?.[side] ?? "0";
  return [`@@ -${start("before")} +${start("after")} @@`, ...kept.map(({ line }) => line)].join(
    "\n",
  );
}

const OUTCOMES: Record<string, ReviewOutcome> = {
  COMMENTED: "commented",
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes_requested",
  DISMISSED: "dismissed",
};

const CHECK_ORDER = ["failed", "cancelled", "pending", "passed"];
export const compareChecks = (a: PullRequestCheck, b: PullRequestCheck): number =>
  CHECK_ORDER.indexOf(a.outcome) - CHECK_ORDER.indexOf(b.outcome);

function readChecks(rollup: Data[]): PullRequestCheck[] {
  const upper = (value: unknown) => text(value).toUpperCase();
  const checks = rollup.map((node): PullRequestCheck => {
    const own = "context" in node;
    const state = upper(own ? node.state : node.conclusion);
    const running = own
      ? state === "PENDING" || state === "EXPECTED"
      : upper(node.status) !== "COMPLETED" || !state;
    const workflow = visibleText(
      record(record(record(node.checkSuite).workflowRun).workflow).name,
      80,
    );
    const name = visibleText(own ? node.context : node.name, 120) || "Check";
    const url = webAddress(own ? node.targetUrl : (node.detailsUrl ?? node.url));
    return {
      name: workflow && workflow !== name ? `${workflow} / ${name}` : name,
      outcome: running
        ? "pending"
        : state === "CANCELLED"
          ? "cancelled"
          : ["SUCCESS", "NEUTRAL", "SKIPPED"].includes(state)
            ? "passed"
            : "failed",
      ...(url ? { url } : {}),
    };
  });
  return checks.sort(compareChecks);
}

/** The pull request in an answer to one of the queries above. */
export const pullRequestIn = (answer: unknown): Data | null => {
  const found = record(record(record(answer).data).repository).pullRequest;
  return found ? record(found) : null;
};

/** The account that asked, in an answer to a query with `viewer{login}`; "" when it isn't there. */
export const accountIn = (answer: unknown): string =>
  visibleText(record(record(record(answer).data).viewer).login, 100);

/** Why nothing may be sent as `shown`, the account the person saw, now that `active` is used. */
export function accountProblem(shown: string, active: string, on?: OnHost): string | undefined {
  const { name } = hostWords(on);
  if (!shown || !active) return `CoWork OS couldn't read which ${name} account is active.`;
  return shown === active
    ? undefined
    : `The active ${name} account is now ${active}, not ${shown}.`;
}

export function cannotSee(account: string, on?: OnHost): string {
  const { name, item } = hostWords(on);
  return `${name} couldn't find this ${item}, or ${account ? `the account ${account}` : "your account"} can't see it.`;
}

/**
 * Reads GitHub's answer to {@link PULL_REQUEST_PAGE_QUERY}, or null when it isn't the pull request
 * that was asked for. The id stays in the main process.
 */
export function readPullRequestPage(
  answer: unknown,
  ref: PullRequestRef,
  readAt: number,
): { id: string; page: PullRequestPage } | null {
  const pr = pullRequestIn(answer);
  const id = text(pr?.id);
  const headSha = readOid(pr?.headRefOid);
  if (!pr || !id || !headSha) return null;
  const contexts = record(record(pr.statusCheckRollup).contexts);
  const status = summarizePullRequest(
    {
      ...pr,
      statusCheckRollup: nodes(contexts),
      comments: nodes(pr.comments),
      reviews: nodes(pr.reviews),
    },
    ref,
    readAt,
  );
  if (!status) return null;
  const entries: PullRequestEntry[] = [];
  for (const node of nodes(pr.comments)) {
    const note = readNote(node);
    entries.push({ kind: "comment", id: note.id, at: note.at, note });
  }
  for (const node of nodes(pr.reviews)) {
    const outcome = OUTCOMES[text(node.state)];
    const note = readNote(node);
    // Without a text of its own a review is only the envelope of its line comments.
    if (!outcome || (outcome === "commented" && !note.body.trim())) continue;
    entries.push({ kind: "review", id: note.id, at: note.at, outcome, note });
  }
  for (const node of nodes(pr.reviewThreads)) {
    const thread = readThread(node);
    if (thread) entries.push({ kind: "thread", id: thread.id, at: thread.at, thread });
  }
  entries.sort((a, b) => a.at - b.at);
  const author = record(pr.author);
  const headOwner =
    pr.isCrossRepository === true
      ? visibleText(record(pr.headRepositoryOwner).login, 100)
      : undefined;
  return {
    id,
    page: {
      status,
      headSha,
      body: text(pr.body),
      author: visibleText(author.login, 100) || "ghost",
      ...(author.__typename === "Bot" ? { bot: true } : {}),
      account: accountIn(answer),
      mine: pr.viewerDidAuthor === true,
      createdAt: time(pr.createdAt),
      ...(headOwner ? { headOwner } : {}),
      additions: count(pr.additions),
      deletions: count(pr.deletions),
      changedFiles: count(pr.changedFiles),
      checks: readChecks(nodes(contexts)),
      entries,
      leftOut: {
        checks: notRead(contexts),
        entries: notRead(pr.comments) + notRead(pr.reviews) + notRead(pr.reviewThreads),
      },
      unfinished: count(record(pr.unfinished).totalCount) > 0,
    },
  };
}

export function threadsOf(page: PullRequestPage): PullRequestThread[] {
  return page.entries.flatMap((entry) => (entry.kind === "thread" ? [entry.thread] : []));
}

const FILE_STATUS: Record<string, PullRequestFile["status"]> = {
  added: "added",
  removed: "removed",
  renamed: "renamed",
  copied: "copied",
};

/**
 * Reads pages of `pulls/{number}/files`. `heads` are the commits the files say they belong to: one
 * when all is well, none when every file was removed (GitHub then names the old commit).
 */
export function readPullRequestFiles(pages: readonly unknown[]): {
  files: PullRequestFile[];
  heads: string[];
} | null {
  const files: PullRequestFile[] = [];
  const heads = new Set<string>();
  for (const page of pages) {
    if (!Array.isArray(page)) return null;
    for (const item of page.map(record)) {
      const path = text(item.filename);
      if (!path || path.length > 4096) continue;
      const status = FILE_STATUS[text(item.status)] ?? "modified";
      const before = text(item.previous_filename);
      const patch = typeof item.patch === "string" && item.patch ? item.patch : undefined;
      files.push({
        path,
        ...(before && before !== path ? { before } : {}),
        status,
        additions: count(item.additions),
        deletions: count(item.deletions),
        ...(patch ? { patch } : {}),
        lines: patch ? patch.split("\n").length : 0,
      });
      if (status === "removed") continue;
      const head =
        /[?&]ref=([0-9a-f]{40,64})$/.exec(text(item.contents_url))?.[1] ??
        /\/blob\/([0-9a-f]{40,64})\//.exec(text(item.blob_url))?.[1];
      if (head) heads.add(head);
    }
  }
  return { files, heads: [...heads] };
}

/** Why a file shows no lines. */
export function noPatchReason(file: PullRequestFile): string {
  if (file.additions + file.deletions > 0) return "The changes in this file are too large to show.";
  if (file.status === "renamed") return "Renamed. Its text is the same.";
  return "Nothing to show here: the file is binary or empty, or its changes were left out.";
}

export type PatchLine = ReturnType<typeof changedLines>[number];
const numberOn = (line: PatchLine, side: PatchSide) =>
  Number(side === "LEFT" ? line.before : line.after);

/** The text of a line, as a draft remembers it. */
const lineText = (line: PatchLine) => line.line.slice(1, 501);

/** What a line says now, or nothing when it isn't in the patch. */
export function quoteOf(patch: string, side: PatchSide, line: number): string | undefined {
  const found = changedLines(patch).find((item) => numberOn(item, side) === line);
  return found && lineText(found);
}

/**
 * Where a comment belongs now. A newer commit moves lines: the same words on one other line are
 * that line. Nothing when they are gone, or stand in several places.
 */
export function placeComment(
  patch: string | undefined,
  { side, line, quote }: { side: PatchSide; line: number; quote: string },
): number | undefined {
  if (!patch) return undefined;
  const lines = changedLines(patch).filter((item) => numberOn(item, side) > 0);
  const same = lines.filter((item) => lineText(item) === quote);
  if (same.some((item) => numberOn(item, side) === line)) return line;
  return same.length === 1 && quote.trim() ? numberOn(same[0], side) : undefined;
}

/** Why only comments can be sent, or nothing. */
export function commentOnlyReason(page: Pick<PullRequestPage, "mine" | "status">): string {
  const { state } = page.status;
  const { item } = hostWords(page.status);
  if (state === "merged" || state === "closed")
    return `This ${item} is ${state}, so you can only comment.`;
  return page.mine ? `You opened this ${item}, so you can only comment.` : "";
}

/** Why a review can't be sent as it is, or nothing. Asked before sending on both sides. */
export function reviewProblem(
  { event, body, comments }: Pick<PullRequestReview, "event" | "body" | "comments">,
  page: Pick<PullRequestPage, "mine" | "status" | "unfinished">,
): string {
  const { name, item } = hostWords(page.status);
  if (page.unfinished)
    return `You have an unfinished review of this ${item} on ${name}. Send or discard it there first.`;
  if (event !== "COMMENT" && commentOnlyReason(page)) return commentOnlyReason(page);
  if (event === "REQUEST_CHANGES" && !body.trim()) return "Say what should change.";
  if (event === "COMMENT" && !body.trim() && comments.length === 0)
    return "Write a comment here or on a line first.";
  if (comments.length > MAX_REVIEW_COMMENTS)
    return `One review takes at most ${MAX_REVIEW_COMMENTS} line comments.`;
  if (
    [body, ...comments.map((comment) => comment.body)].some((one) => one.length > MAX_REVIEW_TEXT)
  )
    return `A comment can have at most ${MAX_REVIEW_TEXT.toLocaleString("en-US")} characters.`;
  return "";
}

/** The button that sends a review: what it does, and to which commit. */
export function reviewAction(event: ReviewEvent, headSha: string): string {
  const commit = `commit ${headSha.slice(0, 7)}`;
  if (event === "APPROVE") return `Approve ${commit}`;
  return event === "COMMENT" ? `Comment on ${commit}` : `Request changes on ${commit}`;
}
