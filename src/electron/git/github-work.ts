import os from "os";
import path from "path";
import {
  GITHUB_WORK_QUERY,
  MAX_GITHUB_PROJECTS,
  MAX_GITHUB_REPOSITORIES,
  gitHubItemKey,
  gitHubItemsIn,
  readGitHubAnswer,
  type GitHubProject,
  type GitHubProjectWork,
  type GitHubWork,
} from "../../shared/github-work";
import { hostWords, onSameHost, repositoryKey } from "../../shared/code-host";
import {
  GITLAB_WORK_QUERY,
  gitLabAccountIn,
  readGitLabAnswer,
} from "../../shared/gitlab-merge-request";
import { MAX_PROJECT_REPOSITORIES } from "../../shared/project-repositories";
import {
  parsePullRequestUrl,
  toPullRequestRef,
  type PullRequestRef,
} from "../../shared/pull-request-follow-up";
import { accountIn } from "../../shared/pull-request-review";
import type { Workspace } from "../../shared/types";
import type { GitHubSessionRow } from "../database/github-sessions-sql";
import { describeRemote, readRepository } from "../onboarding/project-history";
import { askGitLab, glabProblem } from "./gitlab";
import type { HostCliOutput } from "./host-cli";
import { listRepositoryFolders } from "./project-repositories";
import { ghProblem, type RunGh } from "./pull-request-status";
import { sshHosts, type SshHosts } from "./ssh-host-alias";

/** An answer younger than this is used again. */
export const GITHUB_WORK_FRESH_MS = 60_000;
/** Refresh asks GitHub again at most this often. */
const REFRESH_MIN_MS = 5_000;
const CONCURRENCY = 4;

const NAME = /^[A-Za-z0-9][\w.-]{0,99}$/;

/**
 * The repository on github.com or gitlab.com whose pull requests and issues belong to a checkout:
 * the one `gh` or `glab` was told to use, else `upstream` (the checkout is of a fork), else
 * `origin`.
 */
export function gitHubRepositoryOf(
  config: string,
): Pick<GitHubProject, "owner" | "repo" | "host"> | null {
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
    const entry = /^\s*(url|gh-resolved|glab-resolved)\s*=\s*(\S+)\s*$/.exec(line);
    if (!current || !entry) continue;
    if (entry[1] === "url") current.url ??= entry[2];
    else if (entry[1] === "gh-resolved" || entry[2] === "base") current.resolved = entry[2];
  }
  const parse = (address: string | undefined) => {
    // Named like this by convention, when ssh could not say which server the alias means.
    const onGitLab = /^(?:altssh\.)?gitlab\.com(?:-[\w-]+)?\/(.+)$/i.exec(address ?? "");
    if (onGitLab)
      return parsePullRequestUrl(`https://gitlab.com/${onGitLab[1]}/-/merge_requests/1`);
    const match = /^github\.com(?:-[\w-]+)?\/([^/]+)\/([^/]+)$/i.exec(address ?? "");
    if (!match || !NAME.test(match[1]) || !NAME.test(match[2])) return null;
    return toPullRequestRef(match[1], match[2], 1);
  };
  const chosen = [...remotes.values()].find((remote) => remote.resolved);
  const at = (remote: { url?: string } | undefined) =>
    remote?.url ? parse(describeRemote(remote.url)) : null;
  const [upstream, origin] = [at(remotes.get("upstream")), at(remotes.get("origin"))];
  // A fork is on the host of what it was forked from. An upstream elsewhere is only copied from.
  const forkedFrom = origin && upstream?.host !== origin.host ? null : upstream;
  const named =
    chosen?.resolved && chosen.resolved !== "base" ? parse(`github.com/${chosen.resolved}`) : null;
  const found = named ?? at(chosen) ?? forkedFrom ?? origin;
  return found && { ...onSameHost(found), owner: found.owner, repo: found.repo };
}

interface Answer {
  list: ReturnType<typeof readGitHubAnswer>;
  account: string;
  out: HostCliOutput;
  /** Why there is no list, where the command's own words don't say it. */
  reason?: ReturnType<typeof ghProblem>;
}

/** Which session is on which item: by the address in its request, or by its own branch. */
function sessionsByItem(
  sessions: readonly GitHubSessionRow[],
  repositoriesOf: ReadonlyMap<string, readonly string[]>,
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
    if (!session.branch) continue;
    // In a folder of several repositories the session has the same branch in each.
    for (const repository of repositoriesOf.get(session.workspaceId) ?? []) {
      const branch = `${repository}:${session.branch}`;
      if (!byBranch.has(branch)) byBranch.set(branch, session);
    }
  }
  return { byItem, byBranch };
}

/** Open pull requests and issues of the person's projects, read with their own sign-ins. */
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
      /** GitLab's CLI. Without it GitLab projects say that it is missing. */
      runGlab?: RunGh;
      configOf?: (folder: string) => Promise<string | undefined>;
      ssh?: Pick<SshHosts, "resolveConfig">;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** The repository a folder is in or, when it is in none, those of the several it holds. */
  private async repositoriesIn({ id, name, path: root }: Workspace): Promise<GitHubProject[]> {
    const configOf =
      this.deps.configOf ??
      (async (folder: string) => (await readRepository(folder, os.homedir())).config);
    const read = async (at: string, folder?: string): Promise<GitHubProject[] | undefined> => {
      const config = await configOf(at).catch(() => undefined);
      if (config === undefined) return undefined;
      const repository = gitHubRepositoryOf(
        await (this.deps.ssh ?? sshHosts).resolveConfig(config),
      );
      return repository
        ? [{ ...repository, workspaceId: id, name, ...(folder ? { folder } : {}) }]
        : [];
    };
    const own = await read(root);
    if (own) return own;
    let folders: string[] = [];
    try {
      folders = listRepositoryFolders(root);
    } catch {
      // The project's folder is gone, or can't be read.
    }
    if (folders.length > MAX_PROJECT_REPOSITORIES) return [];
    const found = await Promise.all(folders.map((folder) => read(path.join(root, folder), folder)));
    return found.flatMap((project) => project ?? []);
  }

  private async repositories(): Promise<{
    projects: GitHubProject[];
    repositoriesOf: Map<string, string[]>;
  }> {
    const workspaces = [...(await this.deps.workspaces())].sort(
      (a, b) => (b.lastUsedAt ?? b.createdAt) - (a.lastUsedAt ?? a.createdAt),
    );
    const found = await Promise.all(workspaces.map((workspace) => this.repositoriesIn(workspace)));
    const projects = new Map<string, GitHubProject>();
    const repositoriesOf = new Map<string, string[]>();
    let folders = 0;
    found.forEach((inFolder, index) => {
      if (inFolder.length === 0) return;
      repositoriesOf.set(workspaces[index].id, inFolder.map(repositoryKey));
      const full = folders >= MAX_GITHUB_PROJECTS;
      let added = false;
      for (const project of inFolder) {
        const key = repositoryKey(project);
        const listed = projects.get(key);
        if (listed) {
          // Two folders of one repository: the one used last starts the session. A folder that is
          // the repository goes before one that holds others too.
          if (listed.folder && !project.folder) projects.set(key, project);
        } else if (!full && projects.size < MAX_GITHUB_REPOSITORIES) {
          projects.set(key, project);
          added = true;
        }
      }
      if (added) folders++;
    });
    return { projects: [...projects.values()], repositoriesOf };
  }

  /** The projects that have a repository on GitHub or GitLab. Reads their Git settings, asks nobody. */
  async projects(): Promise<GitHubProject[]> {
    return (await this.repositories()).projects;
  }

  /**
   * Sessions that may have opened a pull request, the last used first: they name its address, or
   * work on its branch. Who really opened it is in the session's own events.
   */
  async sessionsOn(pr: PullRequestRef, branch?: string): Promise<string[]> {
    const { repositoriesOf } = await this.repositories();
    const key = gitHubItemKey(pr);
    return (await this.deps.sessions())
      .filter(
        (session) =>
          gitHubItemsIn(session.result).includes(key) ||
          gitHubItemsIn(session.prompt).includes(key) ||
          (!!branch &&
            session.branch === branch &&
            repositoriesOf.get(session.workspaceId)?.includes(repositoryKey(pr))),
      )
      .map((session) => session.id);
  }

  async read(force = false): Promise<GitHubWork> {
    const { projects, repositoriesOf } = await this.repositories();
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
    const { byItem, byBranch } = sessionsByItem(await this.deps.sessions(), repositoriesOf);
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
      return { ...cached, folder: undefined, ...project };
    let request = this.inFlight.get(key);
    if (!request) {
      request = this.ask(project, cached).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, request);
    }
    const work = await request;
    return { ...work, folder: undefined, ...project };
  }

  private async askGitHub(project: GitHubProject): Promise<Answer> {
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
    try {
      // `gh` also fails when only a part, such as the search, was refused. The rest still counts.
      const parsed: unknown = JSON.parse(out.stdout);
      return { list: readGitHubAnswer(parsed, project), account: accountIn(parsed), out };
    } catch {
      return { list: null, account: "", out };
    }
  }

  private async askGitLab(project: GitHubProject): Promise<Answer> {
    const missing: RunGh = async () => ({ code: null, stdout: "", stderr: "", missing: true });
    const { data, out, ok } = await askGitLab(this.deps.runGlab ?? missing, GITLAB_WORK_QUERY, {
      path: `${project.owner}/${project.repo}`,
    });
    const account = gitLabAccountIn(data);
    // A public project is shown to anyone; without a sign-in nothing says what waits for whom.
    if (ok && !account) return { list: null, account, out, reason: "gh_signed_out" };
    const reason = ok ? "not_found" : glabProblem(out);
    return { list: readGitLabAnswer(data, project), account, out, reason };
  }

  private async ask(
    project: GitHubProject,
    before: GitHubProjectWork | undefined,
  ): Promise<GitHubProjectWork> {
    const { name } = hostWords(project);
    const asked = await (project.host === "gitlab"
      ? this.askGitLab(project)
      : this.askGitHub(project));
    const { list: answer, account } = asked;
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
          ? { error: `${name} refused a part of this list, so something may be missing.` }
          : {}),
      };
    } else {
      const reason = asked.reason ?? ghProblem(asked.out);
      if (reason === "gh_missing" || reason === "gh_signed_out")
        this.problems.set(key, (project.host === "gitlab" ? GITLAB_PROBLEMS : PROBLEMS)[reason]);
      const error =
        reason === "not_found"
          ? `${account ? `The ${name} account ${account}` : `Your ${name} account`} can't see this repository.`
          : errorText(reason, name);
      work = {
        ...(before ?? { items: [], openPullRequests: 0, openIssues: 0, readAt: 0 }),
        ...project,
        error: `${error}${before?.readAt ? " This is the list from before." : ""}`,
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

const GITLAB_PROBLEMS = {
  gh_missing:
    "Install the GitLab CLI (`glab`) and run `glab auth login --hostname gitlab.com` to see your open merge requests.",
  gh_signed_out:
    "Run `glab auth login --hostname gitlab.com` in a terminal to see your open merge requests.",
};

function errorText(reason: Exclude<ReturnType<typeof ghProblem>, "not_found">, name: string) {
  switch (reason) {
    case "gh_missing":
      return `The ${name} CLI isn't installed.`;
    case "gh_signed_out":
      return name === "GitHub"
        ? "The GitHub CLI isn't signed in."
        : "The GitLab CLI isn't signed in. Run `glab auth login --hostname gitlab.com` in a terminal.";
    case "rate_limited":
      return name === "GitHub"
        ? "GitHub's hourly limit is reached. Try again later."
        : `${name}'s limit for requests is reached. Try again later.`;
    case "failed":
      return `${name} didn't answer.`;
  }
}
