import os from "os";
import {
  GITHUB_WORK_QUERY,
  MAX_GITHUB_PROJECTS,
  gitHubItemKey,
  gitHubItemsIn,
  readGitHubAnswer,
  type GitHubProject,
  type GitHubProjectWork,
  type GitHubWork,
} from "../../shared/github-work";
import { toPullRequestRef, type PullRequestRef } from "../../shared/pull-request-follow-up";
import type { Workspace } from "../../shared/types";
import type { GitHubSessionRow } from "../database/github-sessions-sql";
import { describeRemote, readRepository } from "../onboarding/project-history";
import { ghProblem, type RunGh } from "./pull-request-status";

/** An answer younger than this is used again. */
export const GITHUB_WORK_FRESH_MS = 60_000;
/** Refresh asks GitHub again at most this often. */
const REFRESH_MIN_MS = 5_000;
const CONCURRENCY = 4;

const NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;

/**
 * The repository on github.com whose pull requests and issues belong to a checkout: the one `gh`
 * was told to use, else `upstream` (the checkout is of a fork), else `origin`.
 */
export function gitHubRepositoryOf(config: string): { owner: string; repo: string } | null {
  const remotes = new Map<string, { url?: string; resolved?: string }>();
  let current: { url?: string; resolved?: string } | undefined;
  for (const line of config.split("\n")) {
    const section = /^\s*\[(.+)\]\s*$/.exec(line);
    if (section) {
      const name = /^remote "(.+)"$/.exec(section[1].trim())?.[1];
      current = undefined;
      if (name) remotes.set(name, (current = remotes.get(name) ?? {}));
      continue;
    }
    const entry = /^\s*(url|gh-resolved)\s*=\s*(\S+)\s*$/.exec(line);
    if (!current || !entry) continue;
    if (entry[1] === "url") current.url ??= entry[2];
    else current.resolved = entry[2];
  }
  const parse = (address: string | undefined) => {
    // An SSH alias such as github.com-work is how people keep two accounts apart.
    const match = /^github\.com(?:-[\w-]+)?\/([^/]+)\/([^/]+)$/i.exec(address ?? "");
    if (!match || !NAME.test(match[1]) || !NAME.test(match[2])) return null;
    return toPullRequestRef(match[1], match[2], 1);
  };
  const chosen = [...remotes.values()].find((remote) => remote.resolved);
  const candidates = [
    chosen?.resolved && chosen.resolved !== "base" ? `github.com/${chosen.resolved}` : undefined,
    ...[chosen, remotes.get("upstream"), remotes.get("origin")].map(
      (remote) => remote?.url && describeRemote(remote.url),
    ),
  ];
  for (const candidate of candidates) {
    const found = parse(candidate);
    if (found) return { owner: found.owner, repo: found.repo };
  }
  return null;
}

const repositoryKey = (project: Pick<GitHubProject, "owner" | "repo">) =>
  `${project.owner}/${project.repo}`.toLowerCase();

/** Which session is on which item: by the address in its request, or by its own branch. */
function sessionsByItem(
  sessions: readonly GitHubSessionRow[],
  repositoryOf: ReadonlyMap<string, string>,
) {
  const byItem = new Map<string, GitHubSessionRow>();
  const byBranch = new Map<string, GitHubSessionRow>();
  // Newest first, so the first one found is the one worked in last.
  for (const session of sessions) {
    const asked = gitHubItemsIn(session.prompt);
    const reported = gitHubItemsIn(session.result);
    // A request or report that lists many is about the list, not work on each of them.
    for (const key of [
      ...(asked.length <= 3 ? asked : []),
      ...(reported.length === 1 ? reported : []),
    ])
      if (!byItem.has(key)) byItem.set(key, session);
    const repository = repositoryOf.get(session.workspaceId);
    const branch = session.branch && repository && `${repository}:${session.branch}`;
    if (branch && !byBranch.has(branch)) byBranch.set(branch, session);
  }
  return { byItem, byBranch };
}

/** Open pull requests and issues of the person's projects, read with their own `gh` sign-in. */
export class GitHubWorkReader {
  private readonly cache = new Map<string, GitHubProjectWork>();
  private readonly asked = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<GitHubProjectWork>>();
  private readonly problems = new Map<string, string>();

  constructor(
    private readonly deps: {
      workspaces(): Promise<Workspace[]> | Workspace[];
      sessions(): Promise<GitHubSessionRow[]> | GitHubSessionRow[];
      run: RunGh;
      configOf?: (folder: string) => Promise<string | undefined>;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private async repositories(): Promise<{
    projects: GitHubProject[];
    repositoryOf: Map<string, string>;
  }> {
    const configOf =
      this.deps.configOf ??
      (async (folder: string) => (await readRepository(folder, os.homedir())).config);
    const workspaces = [...(await this.deps.workspaces())].sort(
      (a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt),
    );
    const found = await Promise.all(
      workspaces.map(async (workspace) => {
        const config = await configOf(workspace.path).catch(() => undefined);
        const repository = config ? gitHubRepositoryOf(config) : null;
        return repository && { ...repository, workspaceId: workspace.id, name: workspace.name };
      }),
    );
    const projects = new Map<string, GitHubProject>();
    const repositoryOf = new Map<string, string>();
    for (const project of found) {
      if (!project) continue;
      const key = repositoryKey(project);
      repositoryOf.set(project.workspaceId, key);
      // Two folders of one repository: the one used last starts the session.
      if (!projects.has(key)) projects.set(key, project);
    }
    return { projects: [...projects.values()].slice(0, MAX_GITHUB_PROJECTS), repositoryOf };
  }

  /** The projects that have a repository on GitHub. Reads their Git settings, asks nobody. */
  async projects(): Promise<GitHubProject[]> {
    return (await this.repositories()).projects;
  }

  /**
   * Sessions that may have opened a pull request, the last used first: they name its address, or
   * work on its branch. Who really opened it is in the session's own events.
   */
  async sessionsOn(pr: PullRequestRef, branch?: string): Promise<string[]> {
    const { repositoryOf } = await this.repositories();
    const key = gitHubItemKey(pr);
    return (await this.deps.sessions())
      .filter(
        (session) =>
          gitHubItemsIn(session.result).includes(key) ||
          gitHubItemsIn(session.prompt).includes(key) ||
          (!!branch &&
            session.branch === branch &&
            repositoryOf.get(session.workspaceId) === repositoryKey(pr)),
      )
      .map((session) => session.id);
  }

  async read(force = false): Promise<GitHubWork> {
    const { projects, repositoryOf } = await this.repositories();
    const results: GitHubProjectWork[] = Array.from({ length: projects.length });
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, projects.length) }, async () => {
        while (next < projects.length) {
          const index = next++;
          results[index] = await this.readProject(projects[index], force);
        }
      }),
    );
    // Without `gh` or its sign-in no project can be read, so one sentence says it for all.
    const problem = projects.length
      ? projects
          .map((project) => this.problems.get(repositoryKey(project)))
          .reduce((all, one) => (all === one ? all : undefined))
      : undefined;
    const { byItem, byBranch } = sessionsByItem(await this.deps.sessions(), repositoryOf);
    return {
      projects: results.map((project) => ({
        ...project,
        items: project.items.map((item) => {
          const session =
            byItem.get(gitHubItemKey(item)) ??
            (item.branch && byBranch.get(`${repositoryKey(project)}:${item.branch}`));
          return session
            ? { ...item, session: { taskId: session.id, title: session.title } }
            : item;
        }),
      })),
      ...(problem ? { problem } : {}),
    };
  }

  private async readProject(project: GitHubProject, force: boolean): Promise<GitHubProjectWork> {
    const key = repositoryKey(project);
    const cached = this.cache.get(key);
    const age = this.now() - (this.asked.get(key) ?? -Infinity);
    // The same answer can belong to another folder by now.
    if (cached && age >= 0 && age < (force ? REFRESH_MIN_MS : GITHUB_WORK_FRESH_MS))
      return { ...cached, ...project };
    let request = this.inFlight.get(key);
    if (!request) {
      request = this.ask(project, cached).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, request);
    }
    const work = await request;
    return { ...work, ...project };
  }

  private async ask(
    project: GitHubProject,
    before: GitHubProjectWork | undefined,
  ): Promise<GitHubProjectWork> {
    const { owner, repo } = project;
    const out = await this.deps.run([
      "api",
      "graphql",
      "--hostname",
      "github.com",
      "-f",
      `query=${GITHUB_WORK_QUERY}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${repo}`,
      "-f",
      `asked=repo:${owner}/${repo} is:pr is:open review-requested:@me`,
    ]);
    let answer: ReturnType<typeof readGitHubAnswer> = null;
    try {
      // `gh` also fails when only a part, such as the search, was refused. The rest still counts.
      answer = readGitHubAnswer(JSON.parse(out.stdout), project);
    } catch {
      answer = null;
    }
    const key = repositoryKey(project);
    const now = this.now();
    let work: GitHubProjectWork;
    this.problems.delete(key);
    if (answer) {
      const { incomplete, ...list } = answer;
      work = {
        ...project,
        ...list,
        readAt: now,
        ...(incomplete
          ? { error: "GitHub refused a part of this list, so something may be missing." }
          : {}),
      };
    } else {
      const reason = ghProblem(out);
      if (reason === "gh_missing" || reason === "gh_signed_out")
        this.problems.set(key, PROBLEMS[reason]);
      work = {
        ...(before ?? { items: [], openPullRequests: 0, openIssues: 0, readAt: 0 }),
        ...project,
        error: `${ERRORS[reason]}${before?.readAt ? " This is the list from before." : ""}`,
      };
    }
    this.asked.set(key, now);
    this.cache.set(key, work);
    return work;
  }
}

const PROBLEMS = {
  gh_missing:
    "Install the GitHub CLI (`gh`) and run `gh auth login` to see your open pull requests and issues.",
  gh_signed_out: "Run `gh auth login` in a terminal to see your open pull requests and issues.",
};

const ERRORS: Record<ReturnType<typeof ghProblem>, string> = {
  gh_missing: "The GitHub CLI isn't installed.",
  gh_signed_out: "The GitHub CLI isn't signed in.",
  not_found: "Your GitHub account can't see this repository.",
  rate_limited: "GitHub's hourly limit is reached. Try again later.",
  failed: "GitHub didn't answer.",
};
