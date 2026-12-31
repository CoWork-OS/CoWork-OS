/**
 * What gitlab.com answers about merge requests, turned into the same status, page, files and list
 * as a pull request on GitHub. Pure functions only.
 */
import type { GitHubItem, GitHubProject, GitHubProjectWork } from "./github-work";
import {
  MAX_BRANCH_CHARS,
  MAX_CHECK_NAMES,
  MAX_CHECK_NAME_CHARS,
  MAX_TITLE_CHARS,
  toPullRequestRef,
  visibleText,
  type PullRequestBlocker,
  type PullRequestChecks,
  type PullRequestFeedback,
  type PullRequestRef,
  type PullRequestReview,
  type PullRequestState,
  type PullRequestStatus,
} from "./pull-request-follow-up";
import {
  compareChecks,
  count,
  excerptOfLines,
  nodes,
  readOid,
  record,
  text,
  time,
  webAddress,
  type Data,
  type PullRequestCheck,
  type PullRequestEntry,
  type PullRequestFile,
  type PullRequestNote,
  type PullRequestPage,
  type PullRequestThread,
  type ReviewOutcome,
} from "./pull-request-review";
import { changedLines } from "./review-patch";

const LISTED = 100;
const WORK_LIMIT = 50;

const JOBS = `count pageInfo{hasNextPage endCursor}
  nodes{name status allowFailure webPath}`;
const MERGE_REQUEST = "currentUser{username} project(fullPath:$path){mergeRequest(iid:$iid)";

/** Costs about 120 of the 250 points GitLab allows one query of a signed-in person. */
export const MERGE_REQUEST_QUERY = `query($path:ID!,$iid:String!){${MERGE_REQUEST}{
  iid title description state draft createdAt author{username bot} userPermissions{createNote}
  sourceBranch targetBranch sourceProjectId targetProjectId sourceProject{fullPath}
  diffHeadSha diffRefs{baseSha startSha headSha} diffStatsSummary{additions deletions fileCount}
  detailedMergeStatus conflicts mergeabilityChecks{identifier status}
  approvalsLeft mergeCommitSha userNotesCount
  approvedBy(first:20){nodes{username}}
  reviewers(first:20){nodes{username mergeRequestInteraction{reviewState}}}
  headPipeline{sha status mergeRequestEventType path jobs(first:100,retried:false){${JOBS}}}
  discussions(last:${LISTED}){nodes{
    id resolvable resolved userPermissions{resolveNote}
    truncatedDiffLines{text oldLine newLine}
    notes(last:50){nodes{
      id body system url createdAt author{username bot} maxAccessLevelOfAuthor
      position{diffRefs{baseSha startSha headSha} filePath oldLine newLine positionType}}}}}
}}}`;

/** The jobs after the first hundred, one page at a time. */
export const MERGE_REQUEST_JOBS_QUERY = `query($path:ID!,$iid:String!,$after:String!){${MERGE_REQUEST}{
  headPipeline{jobs(first:100,after:$after,retried:false){${JOBS}}}
}}}`;

/** What can change under a review while it is written, and the person's latest words there. */
export const MERGE_REQUEST_STATE_QUERY = `query($path:ID!,$iid:String!){${MERGE_REQUEST}{
  state diffHeadSha diffRefs{baseSha startSha headSha}
  approvedBy(first:50){nodes{username}}
  reviewers(first:50){nodes{username mergeRequestInteraction{reviewState}}}
  notes(filter:ONLY_COMMENTS,last:100){nodes{id body author{username}}}
}}}`;

export const GITLAB_WORK_QUERY = `query($path:ID!){currentUser{username} project(fullPath:$path){
  mergeRequests(state:opened,sort:UPDATED_DESC,first:${WORK_LIMIT}){count nodes{
    iid title draft updatedAt sourceBranch sourceProjectId targetProjectId conflicts
    approvalsLeft approvedBy(first:1){nodes{username}}
    headPipeline{status} author{username bot} assignees(first:10){nodes{username}}
    reviewers(first:10){nodes{username mergeRequestInteraction{reviewState}}}}}
}}`;

/** The account that asked, in an answer to one of the queries above; "" when nobody is signed in. */
export const gitLabAccountIn = (answer: unknown): string =>
  nameOf(record(record(answer).data).currentUser);

export const mergeRequestIn = (answer: unknown): Data | null => {
  const found = record(record(record(answer).data).project).mergeRequest;
  return found ? record(found) : null;
};

const nameOf = (user: unknown): string => visibleText(record(user).username, 255);
/** "gid://gitlab/Discussion/1a2b" names what the REST addresses call 1a2b. */
const shortId = (id: unknown): string => /\/(\w+)$/.exec(text(id))?.[1] ?? "";

type Outcome = PullRequestCheck["outcome"];

/** What a job says about the merge request, or nothing: an optional job nobody started. */
function outcomeOf(job: Data): Outcome | null {
  const optional = job.allowFailure === true;
  switch (text(job.status)) {
    case "SUCCESS":
    case "SKIPPED":
      return "passed";
    case "FAILED":
      return optional ? "passed" : "failed";
    case "CANCELED":
    case "CANCELING":
      return optional ? "passed" : "cancelled";
    case "MANUAL":
      return optional ? null : "pending";
    default:
      return "pending";
  }
}

/** The pipeline of the newest commit. One for an older commit says nothing about this one. */
function currentPipeline(mr: Data): Data | null {
  if (!mr.headPipeline) return null;
  const pipeline = record(mr.headPipeline);
  // These run on a commit that GitLab made from the merge request and its target.
  const merged = ["MERGED_RESULT", "MERGE_TRAIN"].includes(text(pipeline.mergeRequestEventType));
  return merged || pipeline.sha === mr.diffHeadSha ? pipeline : null;
}

function readJobs(pipeline: Data | null): { checks: PullRequestCheck[]; succeeded: string[] } {
  if (!pipeline) return { checks: [], succeeded: [] };
  const checks: PullRequestCheck[] = [];
  const succeeded: string[] = [];
  for (const job of nodes(pipeline.jobs)) {
    const outcome = outcomeOf(job);
    if (!outcome) continue;
    const name = visibleText(job.name, 120) || "Job";
    const url = onGitLab(job.webPath);
    checks.push({ name, outcome, ...(url ? { url } : {}) });
    if (job.status === "SUCCESS") succeeded.push(name.slice(0, MAX_CHECK_NAME_CHARS));
  }
  // The pipeline can fail or wait for something that is no job of its own.
  const whole = outcomeOf({ status: pipeline.status });
  if (whole && whole !== "passed" && !checks.some((check) => check.outcome === whole)) {
    const url = onGitLab(pipeline.path);
    checks.push({ name: "Pipeline", outcome: whole, ...(url ? { url } : {}) });
  }
  return { checks: checks.sort(compareChecks), succeeded };
}

const onGitLab = (path: unknown): string | undefined =>
  /^\/[^/]/.test(text(path)) ? webAddress(`https://gitlab.com${text(path)}`) : undefined;

function summarizeJobs(checks: readonly PullRequestCheck[]): PullRequestChecks {
  const total = (outcome: Outcome) => checks.filter((check) => check.outcome === outcome).length;
  const names = (outcome: Outcome) =>
    [
      ...new Set(
        checks
          .filter((check) => check.outcome === outcome)
          .map((check) => check.name.slice(0, MAX_CHECK_NAME_CHARS)),
      ),
    ].slice(0, MAX_CHECK_NAMES);
  return {
    passed: total("passed"),
    failed: total("failed"),
    cancelled: total("cancelled"),
    pending: total("pending"),
    failingNames: names("failed"),
    cancelledNames: names("cancelled"),
  };
}

/** GitLab is still working these out. */
const UNSETTLED = ["UNCHECKED", "CHECKING", "PREPARING", "APPROVALS_SYNCING"];
/** Said by the facts next to them: the jobs, the reviews, the draft mark, the state. */
const SAID_ELSEWHERE = [
  "MERGEABLE",
  "CI_MUST_PASS",
  "CI_STILL_RUNNING",
  "DRAFT_STATUS",
  "NOT_OPEN",
  ...UNSETTLED,
];

function readBlockers(
  mr: Data,
  state: PullRequestState,
  checks: PullRequestChecks,
  review: PullRequestReview,
): PullRequestBlocker[] {
  if (state !== "open" && state !== "draft") return [];
  const found = new Set<PullRequestBlocker>();
  const status = text(mr.detailedMergeStatus);
  const failed = (Array.isArray(mr.mergeabilityChecks) ? mr.mergeabilityChecks.map(record) : [])
    .filter((check) => check.status === "FAILED")
    .map((check) => text(check.identifier));
  for (const reason of new Set([status, ...failed])) {
    if (reason === "CONFLICT") found.add("conflicts");
    else if (reason === "NEED_REBASE") found.add("behind");
    else if (reason === "DISCUSSIONS_NOT_RESOLVED") found.add("unresolved_threads");
    else if (reason === "NOT_APPROVED") found.add("review_required");
    else if (reason === "REQUESTED_CHANGES") found.add("changes_requested");
    else if (!SAID_ELSEWHERE.includes(reason)) found.add("project_rule");
  }
  if (mr.conflicts === true) found.add("conflicts");
  if (checks.failed > 0) found.add("failing_checks");
  if (checks.cancelled > 0) found.add("cancelled_checks");
  if (checks.failed === 0 && checks.pending > 0) found.add("pending_checks");
  // The project wants a pipeline, and there is none for this commit yet.
  const waits = status === "CI_STILL_RUNNING" || status === "CI_MUST_PASS";
  if (waits && !checks.failed && !checks.cancelled) found.add("pending_checks");
  if (review === "changes_requested") found.add("changes_requested");
  if (review === "review_required") found.add("review_required");
  if (state === "draft") found.add("draft");
  return ORDER.filter((blocker) => found.has(blocker));
}

/** Most pressing first. */
const ORDER: readonly PullRequestBlocker[] = [
  "conflicts",
  "failing_checks",
  "cancelled_checks",
  "changes_requested",
  "behind",
  "pending_checks",
  "unresolved_threads",
  "review_required",
  "project_rule",
  "draft",
];

const reviewStates = (mr: Data): string[] =>
  nodes(mr.reviewers).map((one) => text(record(one.mergeRequestInteraction).reviewState));

function readReview(mr: Data): PullRequestReview {
  if (reviewStates(mr).includes("REQUESTED_CHANGES")) return "changes_requested";
  if (count(mr.approvalsLeft) > 0) return "review_required";
  return nodes(mr.approvedBy).length > 0 ? "approved" : null;
}

/** Who may push to the project. Anyone can comment on a public one. */
const TRUSTED = ["Developer", "Maintainer", "Owner"];

/** What GitLab itself writes when somebody decides. The words are its own, not a person's. */
const DECISIONS: Record<string, ReviewOutcome> = {
  "approved this merge request": "approved",
  "requested changes": "changes_requested",
};

/**
 * Reads GitLab's answer to {@link MERGE_REQUEST_QUERY}, or null when it isn't the merge request
 * that was asked for.
 */
export function readMergeRequestPage(
  answer: unknown,
  ref: PullRequestRef,
  readAt: number,
  unfinished = false,
): PullRequestPage | null {
  const mr = mergeRequestIn(answer);
  const headSha = readOid(mr?.diffHeadSha);
  if (!mr || !headSha || text(mr.iid) !== String(ref.number)) return null;
  const account = gitLabAccountIn(answer);
  const author = nameOf(mr.author);
  const isMine = (name: string) => name !== "" && name === account;

  const entries: PullRequestEntry[] = [];
  const feedback: PullRequestFeedback = {};
  let read = 0;
  for (const discussion of nodes(mr.discussions)) {
    const all = nodes(discussion.notes);
    const [first] = all;
    if (!first) continue;
    if (first.system === true) {
      const outcome = DECISIONS[text(first.body).trim()];
      const note = { ...readNote(first, isMine), body: "" };
      if (outcome) entries.push({ kind: "review", id: note.id, at: note.at, outcome, note });
      continue;
    }
    // GitLab writes between the replies, too: "changed this line in version 2 of the diff".
    const written = all.filter((note) => note.system !== true);
    read += written.length;
    for (const note of written) {
      const by = nameOf(note.author);
      // The agent writes with the same account, and would otherwise answer itself.
      if (isMine(by) || by === author) continue;
      const key = TRUSTED.includes(text(note.maxAccessLevelOfAuthor)) ? "trustedAt" : "outsideAt";
      const at = time(note.createdAt);
      if (at > (feedback[key] ?? 0)) feedback[key] = at;
    }
    const notes = written.map((note) => readNote(note, isMine));
    if (discussion.resolvable !== true && notes.length === 1)
      entries.push({ kind: "comment", id: notes[0].id, at: notes[0].at, note: notes[0] });
    else {
      const thread = readThread(discussion, first, notes, mr);
      if (thread) entries.push({ kind: "thread", id: thread.id, at: thread.at, thread });
    }
  }
  entries.sort((a, b) => a.at - b.at);

  const pipeline = currentPipeline(mr);
  const { checks, succeeded } = readJobs(pipeline);
  const jobs = record(pipeline?.jobs);
  const jobsLeftOut = Math.max(0, count(jobs.count) - nodes(jobs).length);
  const stats = record(mr.diffStatsSummary);
  const status = readStatus(mr, ref, readAt, {
    headSha,
    checks: summarizeJobs(checks),
    successfulChecks: succeeded,
    rollupComplete: nodes(jobs).length > 0 && jobsLeftOut === 0,
    feedback,
  });
  const fork = mr.sourceProjectId !== mr.targetProjectId;
  return {
    status,
    headSha,
    body: text(mr.description),
    author: author || "ghost",
    ...(record(mr.author).bot === true ? { bot: true } : {}),
    account,
    mine: isMine(author),
    createdAt: time(mr.createdAt),
    ...(fork
      ? {
          headOwner:
            visibleText(record(mr.sourceProject).fullPath, 255).replace(/\/[^/]*$/, "") || "fork",
        }
      : {}),
    additions: count(stats.additions),
    deletions: count(stats.deletions),
    changedFiles: count(stats.fileCount),
    checks,
    entries,
    leftOut: { checks: jobsLeftOut, entries: Math.max(0, count(mr.userNotesCount) - read) },
    unfinished,
  };
}

function readStatus(
  mr: Data,
  ref: PullRequestRef,
  fetchedAt: number,
  known: Required<Pick<PullRequestStatus, "headSha" | "checks" | "successfulChecks">> &
    Pick<PullRequestStatus, "rollupComplete" | "feedback">,
): PullRequestStatus {
  const rawState = text(mr.state);
  const state: PullRequestState =
    rawState === "merged" || rawState === "closed"
      ? rawState
      : mr.draft === true
        ? "draft"
        : "open";
  const review = readReview(mr);
  const mergeSha = state === "merged" ? readOid(mr.mergeCommitSha) : undefined;
  return {
    ...ref,
    ...known,
    ...(mergeSha ? { mergeSha } : {}),
    title: visibleText(mr.title, MAX_TITLE_CHARS) || `Merge request !${ref.number}`,
    state,
    headBranch: visibleText(mr.sourceBranch, MAX_BRANCH_CHARS),
    baseBranch: visibleText(mr.targetBranch, MAX_BRANCH_CHARS),
    review,
    comments: count(mr.userNotesCount),
    // While a merge is under way the merge request is locked.
    mergeKnown: rawState !== "locked" && !UNSETTLED.includes(text(mr.detailedMergeStatus)),
    blockers: readBlockers(mr, state, known.checks, review),
    fetchedAt,
  };
}

function readNote(node: Data, isMine: (name: string) => boolean): PullRequestNote {
  const name = nameOf(node.author);
  const url = webAddress(node.url);
  return {
    id: shortId(node.id),
    author: name || "ghost",
    ...(record(node.author).bot === true ? { bot: true } : {}),
    ...(isMine(name) ? { mine: true } : {}),
    at: time(node.createdAt),
    body: text(node.body),
    ...(url ? { url } : {}),
  };
}

function readThread(
  discussion: Data,
  first: Data,
  notes: PullRequestNote[],
  mr: Data,
): PullRequestThread | null {
  const id = shortId(discussion.id);
  if (!id) return null;
  const position = record(first.position);
  const path = text(position.filePath);
  // GitLab moves a comment along with its line. One that stayed at an older version lost it.
  const [written, now] = [record(position.diffRefs), record(mr.diffRefs)];
  const outdated =
    !!path && ["baseSha", "startSha", "headSha"].some((sha) => written[sha] !== now[sha]);
  const onText = position.positionType === "text" && !outdated;
  const line = onText ? count(position.newLine) || count(position.oldLine) : 0;
  const resolved = discussion.resolved === true;
  const may =
    discussion.resolvable === true && record(discussion.userPermissions).resolveNote === true;
  return {
    id,
    path,
    ...(line ? { line } : {}),
    side: count(position.newLine) || !count(position.oldLine) ? "RIGHT" : "LEFT",
    resolved,
    outdated,
    canReply: record(mr.userPermissions).createNote === true,
    canResolve: may && !resolved,
    canReopen: may && resolved,
    excerpt: excerptOfLines(
      (Array.isArray(discussion.truncatedDiffLines) ? discussion.truncatedDiffLines : [])
        .map(record)
        .filter((one) => count(one.oldLine) || count(one.newLine))
        .map((one) => ({
          line: text(one.text),
          tone: "",
          before: String(count(one.oldLine) || ""),
          after: String(count(one.newLine) || ""),
        })),
    ),
    notes,
    leftOut: 0,
    at: notes[0].at,
  };
}

/** Reads pages of `merge_requests/:iid/diffs`. */
export function readMergeRequestFiles(pages: readonly unknown[]): PullRequestFile[] | null {
  const files: PullRequestFile[] = [];
  for (const page of pages) {
    if (!Array.isArray(page)) return null;
    for (const item of page.map(record)) {
      const path = text(item.new_path);
      if (!path || path.length > 4096) continue;
      const before = text(item.old_path);
      const patch = text(item.diff).replace(/\n$/, "");
      const lines = patch.startsWith("@@") ? changedLines(patch) : [];
      const shown = lines.length > 0;
      files.push({
        path,
        ...(item.renamed_file === true && before && before !== path ? { before } : {}),
        status:
          item.new_file === true
            ? "added"
            : item.deleted_file === true
              ? "removed"
              : item.renamed_file === true
                ? "renamed"
                : "modified",
        additions: lines.filter(({ tone }) => tone === "add").length,
        deletions: lines.filter(({ tone }) => tone === "delete").length,
        ...(shown ? { patch } : {}),
        lines: lines.length,
      });
    }
  }
  return files;
}

/**
 * Where a comment goes, as GitLab wants it: on an unchanged line by both of its numbers, else by
 * the one it has. Nothing when the line isn't in the changes.
 */
export function gitLabPosition(
  file: PullRequestFile | undefined,
  { side, line }: { side: "LEFT" | "RIGHT"; line: number },
  refs: { baseSha: string; startSha: string; headSha: string },
): Data | undefined {
  const found = file?.patch
    ? changedLines(file.patch).find(
        (one) => Number(side === "LEFT" ? one.before : one.after) === line,
      )
    : undefined;
  if (!file || !found) return undefined;
  return {
    position_type: "text",
    base_sha: refs.baseSha,
    start_sha: refs.startSha,
    head_sha: refs.headSha,
    old_path: file.before ?? file.path,
    new_path: file.path,
    ...(found.before ? { old_line: Number(found.before) } : {}),
    ...(found.after ? { new_line: Number(found.after) } : {}),
  };
}

/** Reads GitLab's answer to {@link GITLAB_WORK_QUERY}, or null when it has no such project. */
export function readGitLabAnswer(
  answer: unknown,
  { owner, repo }: Pick<GitHubProject, "owner" | "repo">,
):
  | (Pick<GitHubProjectWork, "items" | "openPullRequests" | "openIssues"> & { incomplete: boolean })
  | null {
  const found = record(record(answer).data).project;
  if (!found) return null;
  const list = record(found).mergeRequests;
  const me = gitLabAccountIn(answer);
  const items = nodes(list).flatMap((node): GitHubItem[] => {
    const ref = toPullRequestRef(owner, repo, Number(text(node.iid)), "gitlab");
    if (!ref) return [];
    const author = nameOf(node.author);
    const mine = me !== "" && author === me;
    const pipeline = text(record(node.headPipeline).status);
    const review = readReview(node);
    const blocker =
      node.conflicts === true
        ? "conflicts"
        : pipeline === "FAILED"
          ? "failing_checks"
          : review === "changes_requested"
            ? "changes_requested"
            : undefined;
    const asked = nodes(node.reviewers).some(
      (one) =>
        me !== "" &&
        nameOf(one) === me &&
        ["UNREVIEWED", "REVIEW_STARTED"].includes(
          text(record(one.mergeRequestInteraction).reviewState),
        ),
    );
    // People assign their own merge requests to themselves, so that alone waits for nobody.
    const assigned = !mine && me !== "" && nodes(node.assignees).some((one) => nameOf(one) === me);
    const forYou = asked
      ? "review_requested"
      : mine && blocker
        ? "needs_work"
        : assigned
          ? "assigned"
          : undefined;
    const branch = visibleText(node.sourceBranch, 250);
    return [
      {
        kind: "pull_request",
        ...ref,
        title: visibleText(node.title, 200) || `Merge request !${ref.number}`,
        author,
        ...(record(node.author).bot === true ? { bot: true } : {}),
        ...(mine ? { mine } : {}),
        updatedAt: time(node.updatedAt),
        ...(node.draft === true ? { draft: true } : {}),
        ...(branch && node.sourceProjectId === node.targetProjectId ? { branch } : {}),
        ...(blocker ? { blocker } : {}),
        ...(review === "approved" ? { approved: true } : {}),
        ...(forYou ? { forYou } : {}),
      },
    ];
  });
  return {
    items,
    openPullRequests: Math.max(items.length, count(record(list).count)),
    openIssues: 0,
    incomplete: !list,
  };
}
