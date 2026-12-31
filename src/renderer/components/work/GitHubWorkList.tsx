import { CircleDot, GitPullRequest, RefreshCw, Search } from "lucide-react";
import { hostNames, hostWords, itemPlace, repositoryKey } from "../../../shared/code-host";
import { useEffect } from "react";
import {
  compareGitHubItems,
  gitHubItemAction,
  gitHubItemKey,
  gitHubItemNote,
  gitHubProjectLabel,
  type GitHubItem,
  type GitHubProject,
  type GitHubProjectWork,
} from "../../../shared/github-work";
import type { PullRequestTarget } from "../../../shared/pull-request-review";
import type { PullRequestWatch } from "../../../shared/pull-request-watch";
import type { Task } from "../../../shared/types";
import { loadGitHubWork, useGitHubWork } from "../../state/github-work-store";
import { formatHomeSessionTime } from "../../utils/home-sessions";
import { PullRequestWatchList } from "./PullRequestWatchList";
import "./github-work-list.css";

/** Rows shown per section before "Show all". */
const PREVIEW_ROWS = 8;

export interface GitHubFilters {
  query: string;
  /** The project's `repositoryKey`, or "" for every project. */
  project: string;
}

export const NO_GITHUB_FILTERS: GitHubFilters = { query: "", project: "" };

const open = (url: string) => void window.electronAPI?.openExternal?.(url);

/** What is listed: neither filtered out nor watched already, in the order it needs the person. */
export function gitHubSections(
  projects: readonly GitHubProjectWork[],
  watches: readonly PullRequestWatch[],
  filters: GitHubFilters,
): Array<{ id: "for_you" | "pull_request" | "issue"; label: string; items: GitHubItem[] }> {
  const watched = new Set(watches.map((watch) => gitHubItemKey(watch.pr)));
  const query = filters.query.trim().toLowerCase();
  const items = projects
    .filter((project) => !filters.project || repositoryKey(project) === filters.project)
    .flatMap((project) => project.items)
    .filter(
      (item) =>
        !watched.has(gitHubItemKey(item)) &&
        (!query || `${item.title} ${itemPlace(item)} ${item.author}`.toLowerCase().includes(query)),
    )
    .sort(compareGitHubItems);
  // A session takes over what was assigned. A review asked again, or a pull request that got
  // stuck after its session finished, waits for the person all the same.
  const forYou = (item: GitHubItem) =>
    !!item.forYou && (!item.session || item.forYou !== "assigned");
  return [
    { id: "for_you" as const, label: "For you", items: items.filter(forYou) },
    {
      id: "pull_request" as const,
      label: "Pull requests",
      items: items.filter((item) => item.kind === "pull_request" && !forYou(item)),
    },
    {
      id: "issue" as const,
      label: "Issues",
      items: items.filter((item) => item.kind === "issue" && !forYou(item)),
    },
  ].filter((section) => section.items.length > 0);
}

export function GitHubWorkFilters({
  filters,
  onChange,
}: {
  filters: GitHubFilters;
  onChange: (filters: GitHubFilters) => void;
}) {
  const { projects, work, loading } = useGitHubWork();
  if (projects.length === 0) return null;
  const readAt = Math.max(0, ...(work?.projects ?? []).map((project) => project.readAt));
  const updated = readAt
    ? `Updated ${new Date(readAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : "";
  return (
    <div className="work-view-filters">
      <label className="work-view-search">
        <Search size={15} aria-hidden="true" />
        <input
          type="search"
          placeholder="Title, number or author"
          aria-label="Search pull requests and issues"
          value={filters.query}
          onChange={(event) => onChange({ ...filters, query: event.target.value })}
        />
      </label>
      {projects.length > 1 && (
        <label className="work-view-select">
          <span>Project</span>
          <select
            value={filters.project}
            onChange={(event) => onChange({ ...filters, project: event.target.value })}
          >
            <option value="">All</option>
            {projects.map((project) => (
              <option key={repositoryKey(project)} value={repositoryKey(project)}>
                {gitHubProjectLabel(project, projects)}
              </option>
            ))}
          </select>
        </label>
      )}
      <button
        type="button"
        className="work-view-more gh-work-refresh"
        aria-label={`Refresh from ${hostNames(projects)}`}
        title={updated || "Refresh"}
        disabled={loading}
        onClick={() => void loadGitHubWork(true)}
      >
        <RefreshCw size={14} aria-hidden="true" className={loading ? "spinning" : undefined} />
      </button>
    </div>
  );
}

/** Shows a pull request in Work. `row` is the place in the list to come back to. */
export type OpenPullRequest = (target: PullRequestTarget, row: string) => void;

function ItemRow({
  item,
  project,
  now,
  onOpenTask,
  onOpenPullRequest,
  onStart,
}: {
  item: GitHubItem;
  /** Named only when there is more than one. */
  project: string;
  now: number;
  onOpenTask: (taskId: string) => void;
  onOpenPullRequest?: OpenPullRequest;
  onStart: () => void;
}) {
  const Icon = item.kind === "issue" ? CircleDot : GitPullRequest;
  const note = gitHubItemNote(item);
  const action = gitHubItemAction(item);
  const words = hostWords(item);
  const number = `${words.mark}${item.number}`;
  const name = `${item.kind === "issue" ? "issue" : words.item} ${number}`;
  const read = item.kind === "pull_request" ? onOpenPullRequest : undefined;
  const row = gitHubItemKey(item);
  return (
    <li className="gh-work-row">
      <Icon size={15} aria-hidden="true" className="gh-work-icon" />
      <div className="gh-work-main">
        <button
          type="button"
          className="gh-work-title"
          title={`${item.title}\n${read ? "Read and review it here" : `Open on ${words.name}`}`}
          data-row={row}
          onClick={(event) => {
            if (!read || event.metaKey || event.ctrlKey) open(item.url);
            else read({ url: item.url }, row);
          }}
        >
          {item.title}
        </button>
        <span className="gh-work-meta">
          {[
            `${project} ${number}`.trim(),
            item.mine ? "you" : item.author,
            formatHomeSessionTime(item.updatedAt, now),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </div>
      {note && (
        <span
          className={`gh-work-note${item.blocker && note !== "Review requested" ? " bad" : ""}`}
        >
          {note}
        </span>
      )}
      {item.session ? (
        <button
          type="button"
          className="gh-work-action quiet"
          title={item.session.title}
          aria-label={`Open the session on ${name}`}
          onClick={() => onOpenTask(item.session!.taskId)}
        >
          Open session
        </button>
      ) : (
        <button
          type="button"
          className="gh-work-action"
          title="Write the request in a new session. Nothing starts until you send it."
          aria-label={`${action} ${name}`}
          onClick={onStart}
        >
          {action}
        </button>
      )}
    </li>
  );
}

/**
 * The person's GitHub and GitLab: the pull requests CoWork watches, then what is open in their projects,
 * first what waits for them. Each one starts a session or leads to the one that is on it.
 */
export function GitHubWorkList({
  filters,
  expanded,
  onExpand,
  watches,
  tasks,
  onOpenTask,
  onOpenPullRequest,
  onStart,
}: {
  filters: GitHubFilters;
  /** Sections that show all rows. */
  expanded: ReadonlySet<string>;
  onExpand: (expanded: ReadonlySet<string>) => void;
  watches: readonly PullRequestWatch[];
  tasks: readonly Task[];
  onOpenTask: (taskId: string) => void;
  /** Absent where pull requests can only be read on the web. */
  onOpenPullRequest?: OpenPullRequest;
  onStart: (project: GitHubProject, item: GitHubItem) => void;
}) {
  const { projects, work, loading, failed } = useGitHubWork();
  useEffect(() => {
    const load = () => void loadGitHubWork();
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, []);
  const now = Date.now();
  const shown = (work?.projects ?? []).filter(
    (project) => !filters.project || repositoryKey(project) === filters.project,
  );
  const sections = gitHubSections(shown, watches, filters);
  const isFiltered = filters.query.trim() !== "" || filters.project !== "";
  const projectOf = new Map(shown.map((project) => [repositoryKey(project), project]));
  const problem = failed ? "The list couldn't be read." : work?.problem;
  const errors = problem ? [] : shown.filter((project) => project.error);
  // GitHub gives at most fifty of each kind; the rest is one click away.
  const cut = shown.flatMap((project) => {
    const listed = (kind: GitHubItem["kind"]) =>
      project.items.filter((item) => item.kind === kind).length;
    const { name } = hostWords(project);
    if (project.host === "gitlab") {
      const total = project.openPullRequests;
      const read = listed("pull_request");
      return total > read
        ? [
            {
              name,
              url: `https://gitlab.com/${project.owner}/${project.repo}/-/merge_requests`,
              label: `${project.repo} has ${total} open merge requests. The ${read} updated last are listed.`,
            },
          ]
        : [];
    }
    const address = `https://github.com/${project.owner}/${project.repo}`;
    return [
      {
        kind: "pull_request" as const,
        text: "pull requests",
        total: project.openPullRequests,
        url: `${address}/pulls`,
      },
      {
        kind: "issue" as const,
        text: "issues",
        total: project.openIssues,
        url: `${address}/issues`,
      },
    ]
      .filter(({ kind, total }) => total > listed(kind))
      .map(({ kind, text, total, url }) => ({
        name,
        url,
        label: `${project.repo} has ${total} open ${text}. The ${listed(kind)} updated last are listed.`,
      }));
  });

  return (
    <div className="gh-work">
      {watches.length > 0 && (
        <section className="work-view-group" aria-label="Watching">
          <div className="work-view-group-header">
            <h2>Watching</h2>
            <span>{watches.length}</span>
          </div>
          <PullRequestWatchList
            watches={watches}
            tasks={tasks}
            onOpenTask={onOpenTask}
            onOpenPullRequest={onOpenPullRequest}
          />
        </section>
      )}
      {problem && (
        <div role="status" className="work-view-error">
          {problem
            .split("`")
            .map((part, index) => (index % 2 ? <code key={index}>{part}</code> : part))}
          <button
            type="button"
            className="work-view-more"
            disabled={loading}
            onClick={() => void loadGitHubWork(true)}
          >
            Try again
          </button>
        </div>
      )}
      {errors.map((project) => (
        <p key={repositoryKey(project)} role="status" className="work-view-error">
          {project.owner}/{project.repo}: {project.error}
        </p>
      ))}
      {sections.map((section) => {
        const all = expanded.has(section.id);
        return (
          <section key={section.id} className="work-view-group" aria-label={section.label}>
            <div className="work-view-group-header">
              <h2>{section.label}</h2>
              <span>{section.items.length}</span>
              {section.items.length > PREVIEW_ROWS && (
                <button
                  type="button"
                  className="work-view-more"
                  aria-expanded={all}
                  onClick={() => {
                    const next = new Set(expanded);
                    if (!next.delete(section.id)) next.add(section.id);
                    onExpand(next);
                  }}
                >
                  {all ? "Show fewer" : `Show all ${section.items.length}`}
                </button>
              )}
            </div>
            <ul className="gh-work-rows">
              {(all ? section.items : section.items.slice(0, PREVIEW_ROWS)).map((item) => (
                <ItemRow
                  key={gitHubItemKey(item)}
                  item={item}
                  project={projects.length > 1 ? gitHubProjectLabel(item, projects) : ""}
                  now={now}
                  onOpenTask={onOpenTask}
                  onOpenPullRequest={onOpenPullRequest}
                  onStart={() => {
                    const itsProject = projectOf.get(repositoryKey(item));
                    if (itsProject) onStart(itsProject, item);
                  }}
                />
              ))}
            </ul>
          </section>
        );
      })}
      {cut.map(({ name, url, label }) => (
        <p key={url} className="gh-work-cut">
          {label}
          <button type="button" className="work-view-more" onClick={() => open(url)}>
            See all on {name}
          </button>
        </p>
      ))}
      {!work && loading && (
        <p className="work-view-empty" role="status">
          Reading your open pull requests and issues…
        </p>
      )}
      {work && !problem && errors.length === 0 && sections.length === 0 && (
        <p className="work-view-empty">
          {isFiltered
            ? "No open pull request or issue matches."
            : projects.length === 0
              ? "None of your projects has a repository on GitHub or GitLab."
              : `Nothing else is open in your projects on ${hostNames(projects)}.`}
        </p>
      )}
    </div>
  );
}
