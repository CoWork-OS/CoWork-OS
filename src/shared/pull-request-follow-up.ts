/**
 * Following up on pull requests a session opened: spotting them in the session's own tool
 * results, summarizing their GitHub status, and the fixed follow-up messages of the Repair menu.
 * What GitLab answers about a merge request is read in gitlab-merge-request.ts.
 * Pure functions only: shared by the main process and the renderer.
 */
import { itemName, type OnHost } from "./code-host";

export interface PullRequestRef extends OnHost {
  /**
   * Canonical URL, `https://github.com/<owner>/<repo>/pull/<number>` or
   * `https://gitlab.com/<owner>/<repo>/-/merge_requests/<number>`.
   */
  url: string;
  /** On GitLab a group and its subgroups, with slashes between them. */
  owner: string;
  repo: string;
  number: number;
}

export type PullRequestState = "open" | "draft" | "merged" | "closed";
export type PullRequestReview = "approved" | "changes_requested" | "review_required" | null;
export type PullRequestBlocker =
  | "conflicts"
  | "failing_checks"
  | "cancelled_checks"
  | "pending_checks"
  | "changes_requested"
  | "review_required"
  | "behind"
  | "unresolved_threads"
  /** Another rule of the project, which only the host's own page explains. */
  | "project_rule"
  | "draft";

export interface PullRequestChecks {
  passed: number;
  failed: number;
  cancelled: number;
  pending: number;
  /** Names of failing checks, at most {@link MAX_CHECK_NAMES}. */
  failingNames: string[];
  /** Names of cancelled checks, at most {@link MAX_CHECK_NAMES}. */
  cancelledNames: string[];
}

export interface PullRequestFeedback {
  /** Newest comment or review by an owner, member or collaborator of the repository. */
  trustedAt?: number;
  /** Newest comment or review by anyone else, such as a stranger on a public repository. */
  outsideAt?: number;
}

export interface PullRequestStatus extends PullRequestRef {
  title: string;
  state: PullRequestState;
  headBranch: string;
  headSha?: string;
  baseSha?: string;
  /** The commit the merge made on the target branch. */
  mergeSha?: string;
  /** Named checks with an explicit success outcome. Neutral and skipped are excluded. */
  successfulChecks?: string[];
  rollupComplete?: boolean;
  baseBranch: string;
  checks: PullRequestChecks;
  review: PullRequestReview;
  /** Conversation comments plus reviews that left a note. */
  comments: number;
  /** What people other than the pull request's author wrote, split by who may change the code. */
  feedback?: PullRequestFeedback;
  /** False while GitHub is still working out whether it can be merged. */
  mergeKnown?: boolean;
  /** What stands between this pull request and merging, most pressing first. Empty when merged or closed. */
  blockers: PullRequestBlocker[];
  fetchedAt: number;
}

/** What became of the session's own checkout once its pull request was merged. */
export interface MergedCheckout {
  state: "removed" | "kept";
  /** One sentence for the person. */
  text: string;
  /** Something still uses it, so it's looked at again. */
  busy?: true;
  /** Set when only the person's word is missing. Names exactly what `text` describes. */
  removal?: string;
}

export type PullRequestStatusResult =
  | { ok: true; status: PullRequestStatus; checkout?: MergedCheckout }
  | { ok: false; reason: "gh_missing" | "gh_signed_out" | "not_found" | "failed"; message: string };

export type PullRequestRepairKind =
  | "failing_checks"
  | "cancelled_checks"
  | "review_comments"
  | "conflicts";

/** How many pull requests one session lists. */
export const MAX_SESSION_PULL_REQUESTS = 10;
export const MAX_CHECK_NAMES = 8;
export const MAX_TITLE_CHARS = 200;
export const MAX_BRANCH_CHARS = 200;
export const MAX_CHECK_NAME_CHARS = 80;

/** The fields `gh pr view --json` is asked for. */
export const GH_PR_VIEW_FIELDS = [
  "number",
  "title",
  "url",
  "state",
  "isDraft",
  "mergeable",
  "mergeStateStatus",
  "reviewDecision",
  "statusCheckRollup",
  "headRefName",
  "headRefOid",
  "baseRefOid",
  "baseRefName",
  "mergeCommit",
  "comments",
  "reviews",
  "author",
].join(",");

const NAME = "[A-Za-z0-9](?:[A-Za-z0-9_.-]{0,99})";
const PR_URL_EXACT = new RegExp(
  `^https://github\\.com/(${NAME})/(${NAME})/pull/([1-9][0-9]{0,8})$`,
);
const PR_URL_IN_TEXT = new RegExp(
  `https://github\\.com/(${NAME})/(${NAME})/pull/([1-9][0-9]{0,8})(?![0-9A-Za-z_/-])`,
  "g",
);

/** A project on gitlab.com is in a group, and that can be in up to twenty others. */
const GITLAB_NAME = "[A-Za-z0-9_][A-Za-z0-9_.-]{0,254}";
const GITLAB_PATH = `(${GITLAB_NAME}(?:/${GITLAB_NAME}){0,20})/(${GITLAB_NAME})`;
const MR_URL = `https://gitlab\\.com/${GITLAB_PATH}/-/merge_requests/([1-9][0-9]{0,8})`;
const MR_URL_EXACT = new RegExp(`^${MR_URL}$`);
const MR_URL_IN_TEXT = new RegExp(`${MR_URL}(?![0-9A-Za-z_/-])`, "g");

/**
 * Parses the URL of a pull request on github.com or a merge request on gitlab.com; anything else
 * (another host, a sub-page, a query) is null.
 */
export function parsePullRequestUrl(value: unknown): PullRequestRef | null {
  if (typeof value !== "string" || value.length > 300) return null;
  const url = value.trim();
  const match = PR_URL_EXACT.exec(url);
  if (match) return toPullRequestRef(match[1], match[2], Number(match[3]));
  const onGitLab = MR_URL_EXACT.exec(url);
  return onGitLab && toPullRequestRef(onGitLab[1], onGitLab[2], Number(onGitLab[3]), "gitlab");
}

/** A pull request of a repository, or null for a name or number no host can have given out. */
export function toPullRequestRef(
  owner: string,
  repo: string,
  number: number,
  host?: OnHost["host"],
): PullRequestRef | null {
  if (repo.endsWith(".git") || owner.includes("..") || repo.includes("..")) return null;
  if (!Number.isSafeInteger(number) || number < 1) return null;
  return host === "gitlab"
    ? {
        host,
        url: `https://gitlab.com/${owner}/${repo}/-/merge_requests/${number}`,
        owner,
        repo,
        number,
      }
    : { url: `https://github.com/${owner}/${repo}/pull/${number}`, owner, repo, number };
}

/** Pull request URLs in a piece of text, each once, in order. */
export function pullRequestUrlsIn(text: string): PullRequestRef[] {
  const out: PullRequestRef[] = [];
  const seen = new Set<string>();
  const read = text.slice(0, 200_000);
  const found = [
    ...[...read.matchAll(PR_URL_IN_TEXT)].map((match) => ({ match, host: undefined })),
    ...[...read.matchAll(MR_URL_IN_TEXT)].map((match) => ({ match, host: "gitlab" as const })),
  ].sort((a, b) => a.match.index - b.match.index);
  for (const { match, host } of found) {
    const ref = toPullRequestRef(match[1], match[2], Number(match[3]), host);
    if (!ref || seen.has(ref.url.toLowerCase())) continue;
    seen.add(ref.url.toLowerCase());
    out.push(ref);
  }
  return out;
}

const ENV = "^\\s*(?:[A-Za-z_][A-Za-z0-9_]*=\\S*\\s+)*(?:\\S*/)?";
const CREATE_COMMANDS = [
  new RegExp(`${ENV}gh\\s+pr\\s+create(?:\\s|$)`),
  new RegExp(`${ENV}glab\\s+mr\\s+(?:create|new)(?:\\s|$)`),
  // GitLab also opens one for a push that asks for it.
  new RegExp(`${ENV}git\\s(?:.*\\s)?push\\s(?:.*[\\s=])?merge_request\\.create(?:\\s|$)`),
];

/**
 * True for a shell command that runs `gh pr create`, or GitLab's `glab mr create`, as one of its
 * commands (after `;`, `&&`, `||`, `|` or a new line). Text inside quotes doesn't count, so
 * `echo "gh pr create"` isn't one.
 */
export function isPullRequestCreateCommand(command: unknown): boolean {
  if (typeof command !== "string" || command.length > 20_000) return false;
  const unquoted = command.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""');
  return unquoted
    .split(/\n|;|&&|\|\||\|/)
    .some((segment) => CREATE_COMMANDS.some((create) => create.test(segment)));
}

/** True for a connector tool that opens one, such as GitHub's `create_pull_request`. */
export function isPullRequestCreateTool(toolName: unknown): boolean {
  return typeof toolName === "string" && /(^|[_.:-])create_(?:pull|merge)_request$/i.test(toolName);
}

function textOf(value: unknown, depth = 0): string {
  if (typeof value === "string") return value;
  if (depth > 4 || !value || typeof value !== "object") return "";
  if (Array.isArray(value))
    return value
      .slice(0, 50)
      .map((item) => textOf(item, depth + 1))
      .join("\n");
  return Object.values(value as Record<string, unknown>)
    .slice(0, 50)
    .map((item) => textOf(item, depth + 1))
    .join("\n");
}

/**
 * Pull requests a session opened, from its tool calls and results: URLs printed by a
 * `gh pr create` the agent ran, or returned by a connector's `create_pull_request`.
 * A URL the agent merely looked at doesn't count.
 */
export function pullRequestsOpenedIn(
  events: ReadonlyArray<{ type?: string; payload?: unknown }>,
): PullRequestRef[] {
  const commandByToolUse = new Map<string, string>();
  const out: PullRequestRef[] = [];
  const seen = new Set<string>();
  const add = (refs: PullRequestRef[]) => {
    for (const ref of refs) {
      const key = ref.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(ref);
    }
  };
  for (const event of events) {
    const payload =
      event.payload && typeof event.payload === "object"
        ? (event.payload as Record<string, unknown>)
        : null;
    if (!payload) continue;
    const tool = typeof payload.tool === "string" ? payload.tool : "";
    const toolUseId = typeof payload.toolUseId === "string" ? payload.toolUseId : "";
    if (event.type === "tool_call" && tool === "run_command" && toolUseId) {
      const input = payload.input as Record<string, unknown> | undefined;
      if (typeof input?.command === "string") commandByToolUse.set(toolUseId, input.command);
      continue;
    }
    if (event.type !== "tool_result") continue;
    if (tool === "run_command") {
      const result = payload.result as Record<string, unknown> | undefined;
      const command =
        (toolUseId && commandByToolUse.get(toolUseId)) ||
        (typeof result?.command === "string" ? result.command : "");
      if (!isPullRequestCreateCommand(command)) continue;
      add(pullRequestUrlsIn(`${textOf(result?.stdout)}\n${textOf(result?.stderr)}`));
    } else if (isPullRequestCreateTool(tool)) {
      add(pullRequestUrlsIn(textOf(payload.result)));
    }
    if (out.length >= MAX_SESSION_PULL_REQUESTS) break;
  }
  return out.slice(0, MAX_SESSION_PULL_REQUESTS);
}

/** Text from GitHub on one line, without control or invisible characters. */
export function visibleText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value
    .replace(/\p{Cc}|\p{Cf}/gu, " ")
    .trim()
    .slice(0, max);
}

function upper(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

function summarizeChecks(rollup: unknown): PullRequestChecks {
  const checks: PullRequestChecks = {
    passed: 0,
    failed: 0,
    cancelled: 0,
    pending: 0,
    failingNames: [],
    cancelledNames: [],
  };
  if (!Array.isArray(rollup)) return checks;
  for (const item of rollup.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const isStatusContext = upper(entry.__typename) === "STATUSCONTEXT" || "context" in entry;
    let outcome: "passed" | "failed" | "cancelled" | "pending";
    if (isStatusContext) {
      const state = upper(entry.state);
      outcome =
        state === "SUCCESS"
          ? "passed"
          : state === "FAILURE" || state === "ERROR"
            ? "failed"
            : "pending";
    } else if (upper(entry.status) !== "COMPLETED") {
      outcome = "pending";
    } else {
      const conclusion = upper(entry.conclusion);
      if (conclusion === "CANCELLED") outcome = "cancelled";
      else if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(conclusion)) outcome = "passed";
      else outcome = conclusion === "" ? "pending" : "failed";
    }
    checks[outcome] += 1;
    if (outcome === "failed" || outcome === "cancelled") {
      const names = outcome === "failed" ? checks.failingNames : checks.cancelledNames;
      if (names.length >= MAX_CHECK_NAMES) continue;
      const name = visibleText(entry.name ?? entry.context, MAX_CHECK_NAME_CHARS);
      if (name && !names.includes(name)) names.push(name);
    }
  }
  return checks;
}

function loginOf(value: unknown): string {
  const login = value && typeof value === "object" ? (value as Record<string, unknown>).login : "";
  return typeof login === "string" ? login.toLowerCase() : "";
}

/** The repository's own people: only their notes may start work on their own. */
const TRUSTED_ASSOCIATIONS = ["OWNER", "MEMBER", "COLLABORATOR"];

/**
 * When others last wrote on the pull request. Notes by its author are left out: the agent
 * writes with the same account, and would otherwise answer itself.
 */
function summarizeFeedback(data: Record<string, unknown>): PullRequestFeedback {
  const author = loginOf(data.author);
  const out: PullRequestFeedback = {};
  const add = (item: unknown, time: "createdAt" | "submittedAt") => {
    if (!item || typeof item !== "object") return;
    const note = item as Record<string, unknown>;
    if (note.viewerDidAuthor === true || note.isMinimized === true) return;
    if (author && loginOf(note.author) === author) return;
    // An approval without a word asks for nothing, and a pending review isn't sent yet.
    const state = upper(note.state);
    if (state === "PENDING" || (state === "APPROVED" && !visibleText(note.body, 10))) return;
    const at = typeof note[time] === "string" ? Date.parse(note[time] as string) : NaN;
    if (!Number.isFinite(at) || at <= 0) return;
    const key = TRUSTED_ASSOCIATIONS.includes(upper(note.authorAssociation))
      ? "trustedAt"
      : "outsideAt";
    if (at > (out[key] ?? 0)) out[key] = at;
  };
  if (Array.isArray(data.comments)) for (const item of data.comments) add(item, "createdAt");
  if (Array.isArray(data.reviews)) for (const item of data.reviews) add(item, "submittedAt");
  return out;
}

/**
 * Turns `gh pr view --json` output into a status. Returns null when it isn't a pull request
 * object for the expected URL.
 */
export function summarizePullRequest(
  raw: unknown,
  expected: PullRequestRef,
  fetchedAt: number,
): PullRequestStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Record<string, unknown>;
  if (data.number !== expected.number) return null;
  const returned = parsePullRequestUrl(data.url);
  if (returned && returned.url.toLowerCase() !== expected.url.toLowerCase()) return null;

  const rawState = upper(data.state);
  const state: PullRequestState =
    rawState === "MERGED"
      ? "merged"
      : rawState === "CLOSED"
        ? "closed"
        : data.isDraft === true
          ? "draft"
          : "open";
  const decision = upper(data.reviewDecision);
  const review: PullRequestReview =
    decision === "APPROVED"
      ? "approved"
      : decision === "CHANGES_REQUESTED"
        ? "changes_requested"
        : decision === "REVIEW_REQUIRED"
          ? "review_required"
          : null;
  const checks = summarizeChecks(data.statusCheckRollup);
  const rollup = Array.isArray(data.statusCheckRollup) ? data.statusCheckRollup : undefined;
  const successfulChecks = rollup?.slice(0, 500).flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const name = visibleText(item.name ?? item.context, MAX_CHECK_NAME_CHARS);
    const success =
      item.context !== undefined
        ? upper(item.state) === "SUCCESS"
        : upper(item.status) === "COMPLETED" && upper(item.conclusion) === "SUCCESS";
    return name && success ? [name] : [];
  });
  const oid = (v: unknown) =>
    typeof v === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(v)
      ? v.toLowerCase()
      : undefined;
  const conversation = Array.isArray(data.comments) ? data.comments.length : 0;
  const reviewNotes = Array.isArray(data.reviews)
    ? data.reviews.filter(
        (item) =>
          item &&
          typeof item === "object" &&
          typeof (item as Record<string, unknown>).body === "string" &&
          ((item as Record<string, unknown>).body as string).trim() !== "",
      ).length
    : 0;

  const blockers: PullRequestBlocker[] = [];
  if (state === "open" || state === "draft") {
    const mergeState = upper(data.mergeStateStatus);
    if (upper(data.mergeable) === "CONFLICTING" || mergeState === "DIRTY")
      blockers.push("conflicts");
    if (checks.failed > 0) blockers.push("failing_checks");
    if (checks.cancelled > 0) blockers.push("cancelled_checks");
    if (review === "changes_requested") blockers.push("changes_requested");
    if (mergeState === "BEHIND") blockers.push("behind");
    if (checks.failed === 0 && checks.pending > 0) blockers.push("pending_checks");
    if (review === "review_required") blockers.push("review_required");
    if (state === "draft") blockers.push("draft");
  }

  const mergeSha =
    state === "merged" ? oid((data.mergeCommit as { oid?: unknown } | null)?.oid) : undefined;
  return {
    ...expected,
    ...(mergeSha ? { mergeSha } : {}),
    title: visibleText(data.title, MAX_TITLE_CHARS) || `Pull request #${expected.number}`,
    state,
    headBranch: visibleText(data.headRefName, MAX_BRANCH_CHARS),
    ...(oid(data.headRefOid)
      ? {
          headSha: oid(data.headRefOid),
          baseSha: oid(data.baseRefOid),
          successfulChecks,
          rollupComplete:
            !!rollup &&
            rollup.length > 0 &&
            rollup.length <= 500 &&
            rollup.every((item) => item && typeof item === "object"),
        }
      : {}),
    baseBranch: visibleText(data.baseRefName, MAX_BRANCH_CHARS),
    checks,
    review,
    comments: conversation + reviewNotes,
    feedback: summarizeFeedback(data),
    mergeKnown: upper(data.mergeable) === "MERGEABLE" || upper(data.mergeable) === "CONFLICTING",
    blockers,
    fetchedAt,
  };
}

const BLOCKER_TEXT: Record<PullRequestBlocker, string> = {
  conflicts: "Has merge conflicts",
  failing_checks: "Checks failing",
  cancelled_checks: "Checks cancelled",
  pending_checks: "Checks running",
  changes_requested: "Changes requested",
  review_required: "Waiting for review",
  behind: "Behind the base branch",
  unresolved_threads: "Threads not resolved",
  project_rule: "A project rule blocks it",
  draft: "Draft",
};

export function describeBlocker(blocker: PullRequestBlocker): string {
  return BLOCKER_TEXT[blocker];
}

/** The chip's short status, e.g. "Checks failing" or "Ready to merge". */
export function pullRequestHeadline(status: PullRequestStatus): string {
  if (status.state === "merged") return "Merged";
  if (status.state === "closed") return "Closed";
  const first = status.blockers.find((blocker) => blocker !== "draft");
  if (first) return BLOCKER_TEXT[first];
  if (status.state === "draft") return "Draft";
  return "Ready to merge";
}

/**
 * Whether merging can be offered: open, nothing in the way, every check finished, and GitHub has
 * worked out that it merges cleanly.
 */
export function isReadyToMerge(status: PullRequestStatus): boolean {
  return (
    status.state === "open" &&
    status.blockers.length === 0 &&
    status.checks.pending === 0 &&
    status.mergeKnown === true &&
    !!status.headSha
  );
}

export type PullRequestTone = "good" | "bad" | "waiting" | "done";

export function pullRequestTone(status: PullRequestStatus): PullRequestTone {
  if (status.state === "merged" || status.state === "closed") return "done";
  if (
    status.blockers.some((blocker) =>
      ["conflicts", "failing_checks", "changes_requested"].includes(blocker),
    )
  )
    return "bad";
  if (status.blockers.length > 0) return "waiting";
  return "good";
}

/** The Repair menu's choices that apply to this pull request right now. */
export function repairChoices(status: PullRequestStatus): PullRequestRepairKind[] {
  if (status.state === "merged" || status.state === "closed") return [];
  const out: PullRequestRepairKind[] = [];
  if (status.checks.failed > 0) out.push("failing_checks");
  if (status.checks.cancelled > 0) out.push("cancelled_checks");
  if (status.review === "changes_requested" || status.comments > 0) out.push("review_comments");
  if (status.blockers.includes("conflicts") || status.blockers.includes("behind"))
    out.push("conflicts");
  return out;
}

export const REPAIR_LABELS: Record<PullRequestRepairKind, string> = {
  failing_checks: "Fix failing checks",
  cancelled_checks: "Retry cancelled checks",
  review_comments: "Address review comments",
  conflicts: "Update with the base branch",
};

/**
 * The follow-up sent for a Repair choice. Fixed text plus the pull request's number and URL:
 * nothing written on GitHub (check output, comments) is quoted in. The agent reads those itself,
 * as tool output.
 */
export function repairMessage(kind: PullRequestRepairKind, pr: PullRequestRef): string {
  if (pr.host === "gitlab") return gitLabRepairMessage(kind, pr);
  const which = `pull request #${pr.number} (${pr.url})`;
  switch (kind) {
    case "failing_checks":
      return `Checks are failing on ${which}. Look at the failing checks and their logs (for example with \`gh pr checks ${pr.number}\` and \`gh run view --log-failed\`), fix the cause, and push the fix to the same branch.`;
    case "cancelled_checks":
      return `Checks were cancelled on ${which}. Verify the current head commit and latest check results, then retry only the GitHub Actions jobs that are still cancelled on that commit. Report the retry links or explain why a retry was unavailable.`;
    case "review_comments":
      return `Pull request #${pr.number} (${pr.url}) has review comments. Read them (for example with \`gh pr view ${pr.number} --comments\` and the review threads), make the changes they ask for where they're right, push to the same branch, and tell me what you changed and anything you disagreed with.`;
    case "conflicts":
      return `Pull request #${pr.number} (${pr.url}) is out of date with its base branch or has merge conflicts. Bring the base branch into it, resolve any conflicts keeping both sides' intent, run the tests, and push to the same branch.`;
  }
}

function gitLabRepairMessage(kind: PullRequestRepairKind, pr: PullRequestRef): string {
  const name = itemName(pr);
  const which = `${name.charAt(0).toLowerCase()}${name.slice(1)} (${pr.url})`;
  switch (kind) {
    case "failing_checks":
      return `Jobs are failing in the pipeline of ${which}. Look at the failing jobs and their logs (for example with \`glab ci get\` and \`glab ci trace <job>\`), fix the cause, and push the fix to the same branch.`;
    case "cancelled_checks":
      return `Jobs were cancelled in the pipeline of ${which}. Verify the current head commit and its latest pipeline, then retry only the jobs that are still cancelled on that commit. Report the retry links or explain why a retry was unavailable.`;
    case "review_comments":
      return `${name} (${pr.url}) has review comments. Read them (for example with \`glab mr view ${pr.number} --comments\` and the open threads), make the changes they ask for where they're right, push to the same branch, and tell me what you changed and anything you disagreed with.`;
    case "conflicts":
      return `${name} (${pr.url}) is out of date with its target branch or has merge conflicts. Bring the target branch into it, resolve any conflicts keeping both sides' intent, run the tests, and push to the same branch.`;
  }
}

export function isPullRequestRepairKind(value: unknown): value is PullRequestRepairKind {
  return typeof value === "string" && Object.hasOwn(REPAIR_LABELS, value);
}
