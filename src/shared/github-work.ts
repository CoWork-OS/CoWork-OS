/**
 * Open pull requests and issues of the person's own projects, and the message that starts a
 * session on one. Pure functions only: shared by the main process and the renderer.
 */
import { hostWords, repositoryKey, type OnHost } from "./code-host";
import {
  describeBlocker,
  parsePullRequestUrl,
  toPullRequestRef,
  visibleText,
} from "./pull-request-follow-up";

export const GITHUB_WORK_CHANNELS = {
  PROJECTS: "github-work:projects",
  READ: "github-work:read",
} as const;

/** Read per project and kind, the ones updated last. */
export const GITHUB_WORK_LIMIT = 50;
/** Project folders asked about, the ones used last. */
export const MAX_GITHUB_PROJECTS = 12;
/** Repositories asked about in all: one folder can hold several. */
export const MAX_GITHUB_REPOSITORIES = 24;

/** A project on GitHub or, with `host`, on GitLab. */
export interface GitHubProject extends OnHost {
  owner: string;
  repo: string;
  /** The folder a session on this repository starts in. */
  workspaceId: string;
  name: string;
  /** Where the repository is in that folder, when the folder is none itself but holds several. */
  folder?: string;
}

export type GitHubItemKind = "pull_request" | "issue";

export interface GitHubItem extends OnHost {
  kind: GitHubItemKind;
  owner: string;
  repo: string;
  number: number;
  /** Built from the parts above, never taken from GitHub's answer. */
  url: string;
  /** Written by anyone on GitHub: shown, never put in a message to the agent. */
  title: string;
  author: string;
  bot?: boolean;
  mine?: boolean;
  updatedAt: number;
  draft?: boolean;
  /** Only for a branch of this repository. A fork can use any name, also one of a session here. */
  branch?: string;
  /** What stands in a pull request's way, the most pressing one. */
  blocker?: "conflicts" | "failing_checks" | "changes_requested";
  approved?: boolean;
  /** Why it waits for this person. */
  forYou?: "review_requested" | "assigned" | "needs_work";
  /** An open pull request that closes this issue. */
  pullRequest?: number;
  /** The session that works on it already. */
  session?: { taskId: string; title: string };
}

export interface GitHubProjectWork extends GitHubProject {
  items: GitHubItem[];
  openPullRequests: number;
  openIssues: number;
  readAt: number;
  /** Why the list may be old or incomplete, in full sentences. */
  error?: string;
}

export interface GitHubWork {
  projects: GitHubProjectWork[];
  /** Nothing can be read until the person fixes this. */
  problem?: string;
}

export const GITHUB_WORK_QUERY = `query($owner:String!,$name:String!,$asked:String!){
  viewer{login}
  repository(owner:$owner,name:$name){
    pullRequests(states:OPEN,first:${GITHUB_WORK_LIMIT},orderBy:{field:UPDATED_AT,direction:DESC}){
      totalCount
      nodes{number title isDraft updatedAt headRefName isCrossRepository reviewDecision mergeable
        viewerDidAuthor author{login __typename} assignees(first:10){nodes{login}}
        commits(last:1){nodes{commit{statusCheckRollup{state}}}}}
    }
    issues(states:OPEN,first:${GITHUB_WORK_LIMIT},orderBy:{field:UPDATED_AT,direction:DESC}){
      totalCount
      nodes{number title updatedAt viewerDidAuthor author{login __typename}
        assignees(first:10){nodes{login}}
        closedByPullRequestsReferences(first:5){nodes{number state repository{nameWithOwner}}}}
    }
  }
  asked:search(query:$asked,type:ISSUE,first:${GITHUB_WORK_LIMIT}){nodes{...on PullRequest{number}}}
}`;

type Data = Record<string, unknown>;
const record = (value: unknown): Data =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
const nodes = (value: unknown): Data[] => {
  const list = record(value).nodes;
  return Array.isArray(list) ? list.map(record) : [];
};
const count = (value: unknown, listed: number): number => {
  const total = record(value).totalCount;
  return typeof total === "number" && total > listed ? total : listed;
};

/**
 * Reads GitHub's answer to {@link GITHUB_WORK_QUERY}, or null when it has no repository. It is
 * incomplete when the sign-in may not read a part, such as the issues.
 */
export function readGitHubAnswer(
  answer: unknown,
  { owner, repo }: Pick<GitHubProject, "owner" | "repo">,
):
  | (Pick<GitHubProjectWork, "items" | "openPullRequests" | "openIssues"> & { incomplete: boolean })
  | null {
  const data = record(record(answer).data);
  if (!data.repository) return null;
  const repository = record(data.repository);
  const login = visibleText(record(data.viewer).login, 100).toLowerCase();
  const asked = new Set(nodes(data.asked).map((node) => node.number));

  const common = (node: Data, kind: GitHubItemKind): GitHubItem | null => {
    const ref = typeof node.number === "number" ? toPullRequestRef(owner, repo, node.number) : null;
    if (!ref) return null;
    const { number } = ref;
    const author = record(node.author);
    const assigned =
      login !== "" &&
      nodes(node.assignees).some((user) => visibleText(user.login, 100).toLowerCase() === login);
    return {
      kind,
      owner,
      repo,
      number,
      url: kind === "issue" ? `https://github.com/${owner}/${repo}/issues/${number}` : ref.url,
      title:
        visibleText(node.title, 200) || `${kind === "issue" ? "Issue" : "Pull request"} #${number}`,
      author: visibleText(author.login, 100),
      ...(author.__typename === "Bot" ? { bot: true } : {}),
      ...(node.viewerDidAuthor === true ? { mine: true } : {}),
      updatedAt: Date.parse(visibleText(node.updatedAt, 40)) || 0,
      ...(assigned ? { forYou: "assigned" as const } : {}),
    };
  };

  const pullRequests = nodes(repository.pullRequests).flatMap((node) => {
    const item = common(node, "pull_request");
    if (!item) return [];
    const rollup = record(record(nodes(node.commits)[0]?.commit).statusCheckRollup).state;
    if (node.mergeable === "CONFLICTING") item.blocker = "conflicts";
    else if (rollup === "FAILURE" || rollup === "ERROR") item.blocker = "failing_checks";
    else if (node.reviewDecision === "CHANGES_REQUESTED") item.blocker = "changes_requested";
    if (node.reviewDecision === "APPROVED") item.approved = true;
    if (node.isDraft === true) item.draft = true;
    const branch = visibleText(node.headRefName, 250);
    if (branch && node.isCrossRepository === false) item.branch = branch;
    if (asked.has(item.number)) item.forYou = "review_requested";
    else if (item.mine && item.blocker) item.forYou = "needs_work";
    return [item];
  });
  const issues = nodes(repository.issues).flatMap((node) => {
    const item = common(node, "issue");
    if (!item) return [];
    const open = nodes(node.closedByPullRequestsReferences).find(
      (pr) =>
        pr.state === "OPEN" &&
        typeof pr.number === "number" &&
        visibleText(record(pr.repository).nameWithOwner, 250).toLowerCase() ===
          `${owner}/${repo}`.toLowerCase(),
    );
    if (open) {
      item.pullRequest = open.number as number;
      // Somebody is on it; it no longer waits for a start.
      delete item.forYou;
    }
    return [item];
  });
  return {
    items: [...pullRequests, ...issues],
    openPullRequests: count(repository.pullRequests, pullRequests.length),
    openIssues: count(repository.issues, issues.length),
    incomplete: !repository.pullRequests || !repository.issues || !data.asked,
  };
}

const ITEM_URL =
  /https:\/\/github\.com\/([A-Za-z0-9][\w.-]{0,99})\/([A-Za-z0-9][\w.-]{0,99})\/(?:pull|issues)\/([1-9]\d{0,8})(?!\d)/g;
/** A merge request's address, also with one of its tabs or a comment behind it. */
const MERGE_REQUEST_URL =
  /https:\/\/gitlab\.com\/[\w./-]{3,250}?\/-\/merge_requests\/[1-9]\d{0,8}(?!\d)/g;

/** How a project is called in the list: with its owner only when two repositories share a name. */
export function gitHubProjectLabel(
  project: Pick<GitHubProject, "owner" | "repo" | "host">,
  projects: readonly Pick<GitHubProject, "owner" | "repo" | "host">[],
): string {
  const same = projects.filter(({ repo }) => repo.toLowerCase() === project.repo.toLowerCase());
  if (same.length < 2) return project.repo;
  const full = `${project.owner}/${project.repo}`;
  const elsewhere = same.some(
    (one) =>
      one.host !== project.host && `${one.owner}/${one.repo}`.toLowerCase() === full.toLowerCase(),
  );
  return elsewhere ? `${full} (${hostWords(project).name})` : full;
}

/**
 * One key per pull request or issue. GitHub numbers both in one row, so the kind adds nothing;
 * of GitLab only merge requests are listed.
 */
export function gitHubItemKey(
  item: Pick<GitHubItem, "owner" | "repo" | "number" | "host">,
): string {
  return `${repositoryKey(item)}${hostWords(item).mark}${item.number}`;
}

/** The pull requests and issues a text names by their address, each once. */
export function gitHubItemsIn(text: string): string[] {
  const keys = new Set<string>();
  for (const [, owner, repo, number] of text.slice(0, 20_000).matchAll(ITEM_URL))
    keys.add(gitHubItemKey({ owner, repo, number: Number(number) }));
  for (const [url] of text.slice(0, 20_000).matchAll(MERGE_REQUEST_URL)) {
    const mergeRequest = parsePullRequestUrl(url);
    if (mergeRequest) keys.add(gitHubItemKey(mergeRequest));
  }
  return [...keys];
}

/** The one thing worth knowing about an item before starting on it. */
export function gitHubItemNote(item: GitHubItem): string {
  if (item.forYou === "review_requested") return "Review requested";
  if (item.blocker && (item.mine || !item.forYou)) return describeBlocker(item.blocker);
  if (item.forYou === "assigned") return "Assigned to you";
  if (item.pullRequest) return `Pull request #${item.pullRequest} is open`;
  if (item.draft) return "Draft";
  return item.approved ? "Approved" : "";
}

/** What a session does with an item. */
export function gitHubItemAction(item: GitHubItem): "Start" | "Review" | "Continue" {
  if (item.kind === "issue") return "Start";
  return item.mine ? "Continue" : "Review";
}

/**
 * The request that waits in the message box. Fixed text plus the address: nothing that somebody
 * wrote on GitHub is quoted in. The agent reads that itself, as tool output.
 */
export function gitHubStartMessage(item: GitHubItem, folder?: string): string {
  const { number, url } = item;
  // Which of the project's repositories it is about. An odd folder name stays out of the request.
  const where =
    folder && /^[\p{L}\p{N}_.@+/-]{1,100}$/u.test(folder)
      ? `, whose repository is in \`${folder}\``
      : "";
  if (item.host === "gitlab")
    return item.mine
      ? `Continue my merge request !${number} (${url})${where}. Check it out with \`glab\`, read its comments, reviews and pipeline, and tell me what still stands between it and merging. Then fix that, test it, and push to the same branch.`
      : `Review merge request !${number} (${url})${where}. Read its description, discussion and changes with \`glab\`. Tell me what it does, the problems you found, the most serious first, and whether you would merge it. Don't post anything on GitLab.`;
  switch (gitHubItemAction(item)) {
    case "Start":
      return `Work on issue #${number} (${url})${where}. Read it and its comments with \`gh\` first. Then make the change, test it, and show me the result before you open a pull request.`;
    case "Continue":
      return `Continue my pull request #${number} (${url})${where}. Check it out with \`gh\`, read its comments, reviews and checks, and tell me what still stands between it and merging. Then fix that, test it, and push to the same branch.`;
    case "Review":
      return `Review pull request #${number} (${url})${where}. Read its description, discussion and changes with \`gh\`. Tell me what it does, the problems you found, the most serious first, and whether you would merge it. Don't post anything on GitHub.`;
  }
}

/** Not started yet first, people before bots, and the latest change first. */
export function compareGitHubItems(a: GitHubItem, b: GitHubItem): number {
  return (
    Number(!!a.session) - Number(!!b.session) ||
    Number(!!a.bot) - Number(!!b.bot) ||
    b.updatedAt - a.updatedAt
  );
}
