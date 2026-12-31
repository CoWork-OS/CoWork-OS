/**
 * Asks gitlab.com with the person's own `glab` sign-in. Every request names gitlab.com itself, so
 * an address in a session can never send that sign-in to another server.
 */
import path from "path";
import {
  MERGE_REQUEST_JOBS_QUERY,
  MERGE_REQUEST_QUERY,
  gitLabAccountIn,
  mergeRequestIn,
  readMergeRequestPage,
} from "../../shared/gitlab-merge-request";
import { hostWords } from "../../shared/code-host";
import {
  visibleText,
  type PullRequestRef,
  type PullRequestStatusResult,
} from "../../shared/pull-request-follow-up";
import {
  cannotSee,
  nodes,
  readOid,
  record,
  type Data,
  type PullRequestFailure,
  type PullRequestPage,
} from "../../shared/pull-request-review";
import { createLogger } from "../utils/logger";
import { isInstalled, runHostCli, type HostCliOutput, type RunHostCli } from "./host-cli";

const logger = createLogger("GitLab");

const HOST = "gitlab.com";
const ANSWER_MAX_BYTES = 32 * 1024 * 1024;
/** Pages of jobs after the first one, and of commits. */
const MORE_PAGES = 4;

/**
 * Where `glab` is looked for: install folders only the system or its administrator writes to, and
 * Homebrew's, as for `gh`.
 */
export function glabCandidates(platform: NodeJS.Platform = process.platform): string[] {
  if (platform === "win32") {
    const programFiles = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]].filter(
      (dir): dir is string => typeof dir === "string" && /^[A-Za-z]:\\/.test(dir),
    );
    const roots = programFiles.length ? programFiles : ["C:\\Program Files"];
    return roots.map((root) => path.win32.join(root, "glab", "glab.exe"));
  }
  const dirs =
    platform === "darwin"
      ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
      : ["/usr/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin", "/snap/bin"];
  return dirs.map((dir) => path.posix.join(dir, "glab"));
}

/** A token in the environment, unless the person uses it for another GitLab server. */
export function glabSettings(env: NodeJS.ProcessEnv): Record<string, string | undefined> {
  const server = env.GITLAB_HOST || env.GL_HOST || env.GITLAB_URI || "";
  const forGitLabCom = !server || /^(?:https?:\/\/)?gitlab\.com\/?$/i.test(server);
  return {
    NO_PROMPT: "1",
    GLAB_NO_PROMPT: "1",
    GLAB_CHECK_UPDATE: "false",
    GLAB_SEND_TELEMETRY: "false",
    GLAB_SHOW_WHATS_NEW: "false",
    GLAB_CONFIG_DIR: env.GLAB_CONFIG_DIR,
    ...(forGitLabCom
      ? {
          GITLAB_TOKEN: env.GITLAB_TOKEN,
          GITLAB_ACCESS_TOKEN: env.GITLAB_ACCESS_TOKEN,
        }
      : {}),
  };
}

export const runGlab: RunHostCli = (args, options) =>
  runHostCli(glabCandidates().find(isInstalled) ?? null, args, options, glabSettings(process.env));

export interface GitLabAnswer {
  /** GitLab took the request. */
  ok: boolean;
  data: unknown;
  /** What GitLab says went wrong. */
  message: string;
  out: HostCliOutput;
}

const parse = (json: string): unknown => {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
};

/** GitLab's own words in `{message}`, `{error}` or `{errors}`, on one line. */
function messageIn(data: unknown): string {
  const { message, error, errors } = record(data);
  const flat = (value: unknown): string =>
    typeof value === "string"
      ? value
      : Array.isArray(value)
        ? value.map((one) => flat(record(one).message ?? one)).join(", ")
        : value && typeof value === "object"
          ? Object.entries(value)
              .map(([name, one]) => `${name}: ${flat(one)}`)
              .join(", ")
          : "";
  return visibleText(flat(message ?? error ?? errors), 200).replace(/\.$/, "");
}

async function call(run: RunHostCli, args: string[], body?: Data): Promise<GitLabAnswer> {
  const out = await run(
    [
      "api",
      "--hostname",
      HOST,
      ...args,
      ...(body ? ["-H", "Content-Type: application/json", "--input", "-"] : []),
    ],
    {
      ...(body ? { input: JSON.stringify(body) } : {}),
      maxBuffer: ANSWER_MAX_BYTES,
    },
  );
  const data = parse(out.stdout);
  return { ok: out.code === 0, data, message: messageIn(data), out };
}

export const askGitLab = (run: RunHostCli, query: string, variables: Data): Promise<GitLabAnswer> =>
  call(run, ["-X", "POST", "graphql"], { query, variables });

/** One of the merge request's own REST addresses; `at` is what stands behind its number. */
export const callMergeRequest = (
  run: RunHostCli,
  pr: PullRequestRef,
  method: "GET" | "POST" | "PUT" | "DELETE",
  at: string,
  body?: Data,
): Promise<GitLabAnswer> =>
  call(
    run,
    [
      "-X",
      method,
      `projects/${encodeURIComponent(`${pr.owner}/${pr.repo}`)}/merge_requests/${pr.number}${at}`,
    ],
    body,
  );

export const named = (pr: PullRequestRef) => ({
  path: `${pr.owner}/${pr.repo}`,
  iid: String(pr.number),
});

export type GitLabProblem =
  | "gh_missing"
  | "gh_signed_out"
  | "not_found"
  | "rate_limited"
  | "failed";

/** Why `glab` gave no answer. */
export function glabProblem({ stderr, stdout, missing }: HostCliOutput): GitLabProblem {
  if (missing) return "gh_missing";
  const said = `${stderr}\n${stdout.slice(0, 2000)}`.toLowerCase();
  if (/glab auth login|http 401|401 unauthorized|invalid_token|keyring/.test(said))
    return "gh_signed_out";
  if (/http 429|too many requests|rate limit/.test(said)) return "rate_limited";
  return /http 404|404 .*not found/.test(said) ? "not_found" : "failed";
}

const { signIn } = hostWords({ host: "gitlab" });
export const GITLAB_PROBLEMS: Record<Exclude<GitLabProblem, "not_found">, string> = {
  gh_missing: `Install the GitLab CLI (\`glab\`), then run \`${signIn}\` in a terminal.`,
  gh_signed_out: `Run \`${signIn}\` in a terminal, then try again.`,
  rate_limited: "GitLab's limit for requests is reached. Try again in a few minutes.",
  failed: "GitLab didn't answer. Try again.",
};

/** The account `glab` acts as on gitlab.com now, or "". No token is read here. */
export async function gitLabAccount(run: RunHostCli): Promise<string> {
  return gitLabAccountIn((await askGitLab(run, "{currentUser{username}}", {})).data);
}

/**
 * Why an answer has no merge request. GitLab shows public projects to anyone, so an answer without
 * an account means that nobody is signed in.
 */
export function gitLabFailure(pr: PullRequestRef, answer: GitLabAnswer): PullRequestFailure {
  const account = gitLabAccountIn(answer.data);
  const reason: GitLabProblem = answer.ok
    ? account
      ? "not_found"
      : "gh_signed_out"
    : glabProblem(answer.out);
  logger.warn(`Couldn't read ${pr.owner}/${pr.repo}!${pr.number} (exit ${answer.out.code}).`);
  return {
    ok: false,
    reason,
    message: reason === "not_found" ? cannotSee(account, pr) : GITLAB_PROBLEMS[reason],
  };
}

/** A merge request with everything the page and the chip show. */
export async function readMergeRequest(
  run: RunHostCli,
  pr: PullRequestRef,
  now: () => number,
  drafts = false,
): Promise<{ ok: true; page: PullRequestPage } | PullRequestFailure> {
  const [answer, waiting] = await Promise.all([
    askGitLab(run, MERGE_REQUEST_QUERY, named(pr)),
    drafts ? callMergeRequest(run, pr, "GET", "/draft_notes?per_page=1") : undefined,
  ]);
  const mr = mergeRequestIn(answer.data);
  if (!mr || !gitLabAccountIn(answer.data)) return gitLabFailure(pr, answer);
  await addJobs(run, pr, mr);
  if (mr.state === "merged" && !readOid(mr.mergeCommitSha)) await addMergedCommit(run, pr, mr);
  // GitLab works out whether it merges cleanly only once this address was asked for it.
  if (mr.state === "opened" && ["UNCHECKED", "CHECKING"].includes(String(mr.detailedMergeStatus)))
    await callMergeRequest(run, pr, "GET", "");
  const unfinished = Array.isArray(waiting?.data) && waiting.data.length > 0;
  const page = readMergeRequestPage(answer.data, pr, now(), unfinished);
  return page ? { ok: true, page } : gitLabFailure(pr, answer);
}

/** Adds the jobs after the first hundred, so a failing one can't hide there. */
async function addJobs(run: RunHostCli, pr: PullRequestRef, mr: Data): Promise<void> {
  const jobs = record(record(mr.headPipeline).jobs);
  let next = record(jobs.pageInfo);
  for (let page = 0; page < MORE_PAGES && next.hasNextPage === true; page++) {
    const answer = await askGitLab(run, MERGE_REQUEST_JOBS_QUERY, {
      ...named(pr),
      after: next.endCursor,
    });
    const more = record(record(mergeRequestIn(answer.data)?.headPipeline).jobs);
    if (!nodes(more).length) return;
    jobs.nodes = [...nodes(jobs), ...nodes(more)];
    next = record(more.pageInfo);
  }
}

/** A squash or a fast-forward makes no merge commit. Its last commit is on the target then. */
async function addMergedCommit(run: RunHostCli, pr: PullRequestRef, mr: Data): Promise<void> {
  const { squash_commit_sha: squashed, sha } = record(
    (await callMergeRequest(run, pr, "GET", "")).data,
  );
  mr.mergeCommitSha = readOid(squashed) ?? readOid(sha);
}

/**
 * The newest commit of the target branch, which a release review compares with its own. The merge
 * request itself only says where its branch once left the target.
 */
async function branchHead(
  run: RunHostCli,
  pr: PullRequestRef,
  branch: string,
): Promise<string | undefined> {
  const project = encodeURIComponent(`${pr.owner}/${pr.repo}`);
  const { ok, data } = await call(run, [
    "-X",
    "GET",
    `projects/${project}/repository/branches/${encodeURIComponent(branch)}`,
  ]);
  return ok ? readOid(record(record(data).commit).id) : undefined;
}

export async function readMergeRequestStatus(
  run: RunHostCli,
  pr: PullRequestRef,
  now: () => number,
): Promise<PullRequestStatusResult> {
  const read = await readMergeRequest(run, pr, now);
  if (read.ok) {
    const { status } = read.page;
    if (status.state === "open" || status.state === "draft")
      status.baseSha = await branchHead(run, pr, status.baseBranch);
    return { ok: true, status };
  }
  const { reason, message } = read;
  return reason === "gh_missing" || reason === "gh_signed_out" || reason === "not_found"
    ? { ok: false, reason, message }
    : { ok: false, reason: "failed", message };
}

/** Whether a commit is part of a merge request. */
export async function hasMergeRequestCommit(
  run: RunHostCli,
  pr: PullRequestRef,
  commit: string,
): Promise<boolean> {
  for (let page = 1; page <= MORE_PAGES; page++) {
    const { ok, data } = await callMergeRequest(
      run,
      pr,
      "GET",
      `/commits?per_page=100&page=${page}`,
    );
    if (!ok || !Array.isArray(data)) return false;
    if (data.some((one) => record(one).id === commit)) return true;
    if (data.length < 100) return false;
  }
  return false;
}

/**
 * Merges exactly `headSha`, the way the project and the merge request say: squash, branch removal
 * and all its rules stay as they are set on GitLab.
 */
export const acceptMergeRequest = (
  run: RunHostCli,
  pr: PullRequestRef,
  headSha: string,
): Promise<GitLabAnswer> => callMergeRequest(run, pr, "PUT", "/merge", { sha: headSha });
