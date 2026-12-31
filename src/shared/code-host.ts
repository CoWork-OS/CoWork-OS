/**
 * Where a pull request lives, and what it is called there. GitLab calls it a merge request; the
 * code here says pull request for both.
 */
export interface OnHost {
  /** Absent means GitHub, as in everything stored before there was a second host. */
  host?: "gitlab";
}

export interface HostWords {
  name: "GitHub" | "GitLab";
  item: "pull request" | "merge request";
  /** What stands before its number. */
  mark: "#" | "!";
  cli: "gh" | "glab";
  signIn: string;
}

const GITHUB: HostWords = {
  name: "GitHub",
  item: "pull request",
  mark: "#",
  cli: "gh",
  signIn: "gh auth login",
};
const GITLAB: HostWords = {
  name: "GitLab",
  item: "merge request",
  mark: "!",
  cli: "glab",
  signIn: "glab auth login --hostname gitlab.com",
};

export const hostWords = (on: OnHost | null | undefined): HostWords =>
  on?.host === "gitlab" ? GITLAB : GITHUB;

/** Only `host`, to copy it from one thing to another. */
export const onSameHost = (on: OnHost): OnHost => (on.host === "gitlab" ? { host: "gitlab" } : {});

export const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** "Pull request #12" or "Merge request !12". */
export const itemName = (pr: OnHost & { number: number }): string =>
  `${capitalized(hostWords(pr).item)} ${hostWords(pr).mark}${pr.number}`;

/** "owner/repo #12" or "group/project !12". */
export const itemPlace = (pr: OnHost & { owner: string; repo: string; number: number }): string =>
  `${pr.owner}/${pr.repo} ${hostWords(pr).mark}${pr.number}`;

/** One key per repository. The same name on two hosts is two repositories. */
export const repositoryKey = (on: OnHost & { owner: string; repo: string }): string =>
  `${on.host === "gitlab" ? "gitlab:" : ""}${on.owner}/${on.repo}`.toLowerCase();

/** What the hosts of several projects are called together. */
export function hostNames(all: readonly OnHost[]): string {
  const names = new Set(all.map((one) => hostWords(one).name));
  return [...names].sort().join(" and ") || GITHUB.name;
}
