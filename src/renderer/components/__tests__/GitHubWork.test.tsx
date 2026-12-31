import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildComposerDraftKey } from "../../../shared/composer-drafts";
import type { GitHubItem, GitHubProjectWork, GitHubWork } from "../../../shared/github-work";
import { newPullRequestWatch } from "../../../shared/pull-request-watch";
import { ComposerDraftStore } from "../../state/composer-draft-store";
import { draftGitHubSession } from "../../utils/github-work-draft";
import {
  GitHubWorkFilters,
  GitHubWorkList,
  NO_GITHUB_FILTERS,
  gitHubSections,
} from "../work/GitHubWorkList";

const state = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock("../../state/github-work-store", () => ({
  loadGitHubWork: vi.fn(),
  useGitHubWork: () => ({
    projects: [],
    work: null,
    loading: false,
    failed: false,
    ...state.current,
  }),
}));

// One time for every item: the list puts the newest first, so a clock read per item can reorder it.
const UPDATED_AT = Date.now();
const item = (number: number, body: Partial<GitHubItem> = {}): GitHubItem => ({
  kind: "issue",
  owner: "acme",
  repo: "widgets",
  number,
  url: `https://github.com/acme/widgets/issues/${number}`,
  title: `Item ${number}`,
  author: "sam",
  updatedAt: UPDATED_AT,
  ...body,
});
const project = (
  items: GitHubItem[],
  body: Partial<GitHubProjectWork> = {},
): GitHubProjectWork => ({
  owner: "acme",
  repo: "widgets",
  workspaceId: "w1",
  name: "widgets",
  items,
  openPullRequests: items.filter((entry) => entry.kind === "pull_request").length,
  openIssues: items.filter((entry) => entry.kind === "issue").length,
  readAt: 1,
  ...body,
});
const list = (work: GitHubWork | null, filters = NO_GITHUB_FILTERS, extra = {}) => {
  state.current = { work, projects: work?.projects ?? [], ...extra };
  return renderToStaticMarkup(
    <GitHubWorkList
      filters={filters}
      expanded={new Set()}
      onExpand={() => undefined}
      watches={[]}
      tasks={[]}
      onOpenTask={() => undefined}
      onStart={() => undefined}
    />,
  );
};

afterEach(() => {
  state.current = {};
});

describe("GitHub in Work", () => {
  const items = [
    item(1, { kind: "pull_request", forYou: "review_requested" }),
    item(2, { kind: "pull_request" }),
    item(3, { forYou: "assigned" }),
    item(4),
    item(5, { forYou: "assigned", session: { taskId: "t", title: "On it" } }),
  ];
  const numbers = (...args: Parameters<typeof gitHubSections>) =>
    Object.fromEntries(
      gitHubSections(...args).map((section) => [
        section.id,
        section.items.map((entry) => entry.number),
      ]),
    );

  it("puts what waits for the person first, each item once", () => {
    expect(numbers([project(items)], [], NO_GITHUB_FILTERS)).toEqual({
      for_you: [1, 3],
      pull_request: [2],
      issue: [4, 5],
    });
  });

  it("keeps a pull request that needs the person first, also when a session worked on it", () => {
    const session = { taskId: "t", title: "Made it" };
    const pulls = [
      item(7, { kind: "pull_request", mine: true, forYou: "needs_work", session }),
      item(8, { kind: "pull_request", forYou: "review_requested", session }),
      item(9, { kind: "pull_request", session }),
    ];
    const found = numbers([project(pulls)], [], NO_GITHUB_FILTERS);
    expect(found.for_you).toEqual(expect.arrayContaining([7, 8]));
    expect(found.pull_request).toEqual([9]);
  });

  it("sorts across projects, so started work comes last whatever project it is in", () => {
    const other = project([item(6, { repo: "gears", updatedAt: 1 })], { repo: "gears" });
    expect(numbers([project([items[4]]), other], [], NO_GITHUB_FILTERS)).toEqual({
      issue: [6, 5],
    });
  });

  it("leaves out what is watched already and what the filters exclude", () => {
    const watch = newPullRequestWatch(
      "t",
      { owner: "Acme", repo: "Widgets", number: 2, url: "https://github.com/Acme/Widgets/pull/2" },
      0,
    );
    expect(numbers([project(items)], [watch], NO_GITHUB_FILTERS)).not.toHaveProperty(
      "pull_request",
    );
    expect(numbers([project(items)], [], { query: "#4", project: "" })).toEqual({ issue: [4] });
    expect(numbers([project(items)], [], { query: "", project: "acme/other" })).toEqual({});
  });

  it("offers a start, or the session that is on it", () => {
    const html = list({ projects: [project(items)] });
    expect(html).toContain('aria-label="Review pull request #1"');
    expect(html).toContain('aria-label="Start issue #4"');
    expect(html).toContain('aria-label="Open the session on issue #5"');
    expect(html).not.toContain('aria-label="Start issue #5"');
    // With one project its name says nothing.
    expect(html).not.toContain("widgets #");
    const several = [project(items), project([], { repo: "gears" })];
    expect(list({ projects: several })).toContain(">widgets #4 ");
    const alike = [project(items), project([], { owner: "other" })];
    expect(list({ projects: alike })).toContain(">acme/widgets #4 ");
  });

  it("says that more is open than it lists", () => {
    const html = list({ projects: [project(items, { openIssues: 312 })] });
    expect(html).toContain("widgets has 312 open issues. The 3 updated last are listed.");
    expect(html).not.toContain("open pull requests. The");
  });

  it("tells apart reading, nothing open, no match, and a failure", () => {
    expect(list(null, NO_GITHUB_FILTERS, { loading: true })).toContain("Reading your open");
    expect(list({ projects: [project([])] })).toContain("Nothing else is open");
    expect(list({ projects: [project(items)] }, { query: "zzz", project: "" })).toContain(
      "No open pull request or issue matches.",
    );
    expect(list({ projects: [] })).toContain("None of your projects");
    const signedOut = list({
      projects: [project([], { error: "The GitHub CLI isn't signed in." })],
      problem: "Run `gh auth login` in a terminal.",
    });
    expect(signedOut).toContain("<code>gh auth login</code>");
    expect(signedOut).not.toContain("Nothing else is open");
    expect(signedOut).not.toContain("isn&#x27;t signed in");
    const partly = list({ projects: [project(items, { error: "GitHub was away." })] });
    expect(partly).toContain("acme/widgets: GitHub was away.");
    expect(partly).toContain("Item 4");
  });

  it("offers a project choice only when there are several", () => {
    const filters = () =>
      renderToStaticMarkup(
        <GitHubWorkFilters filters={NO_GITHUB_FILTERS} onChange={() => undefined} />,
      );
    state.current = { projects: [project([])] };
    expect(filters()).not.toContain("<select");
    state.current = { projects: [project([]), project([], { repo: "gears" })] };
    expect(filters()).toContain(">gears</option>");
  });
});

describe("drafting a session from GitHub", () => {
  const owner = { scope: "local", workspaceId: "w1", taskId: null } as const;

  it("writes the request, on its own branch, once", async () => {
    const store = new ComposerDraftStore();
    await draftGitHubSession(store, project([]), item(4));
    await draftGitHubSession(store, project([]), item(4));
    const draft = await store.load(owner);
    expect(draft?.text.match(/Work on issue #4/g)).toHaveLength(1);
    expect(draft?.checkout).toEqual({ mode: "worktree" });
  });

  it("says which of the project's repositories it is about", async () => {
    const store = new ComposerDraftStore();
    await draftGitHubSession(store, project([], { folder: "shop-api" }), item(4));
    expect((await store.load(owner))?.text).toContain(", whose repository is in `shop-api`.");
  });

  it("writes nothing when the saved draft can't be read", async () => {
    const upsert = vi.fn();
    const store = new ComposerDraftStore({
      transport: { get: () => Promise.reject(new Error("busy")), upsert } as never,
    });
    await expect(draftGitHubSession(store, project([]), item(4))).rejects.toThrow("busy");
    expect(store.get(buildComposerDraftKey(owner))).toBeNull();
    expect(upsert).not.toHaveBeenCalled();
  });

  it("keeps what the person was writing, and the checkout they chose", async () => {
    const store = new ComposerDraftStore();
    store.update(owner, { text: "My own words", checkout: { mode: "local" } });
    await draftGitHubSession(store, project([]), item(4));
    const draft = await store.load(owner);
    expect(draft?.text).toMatch(/^My own words\n\nWork on issue #4 /);
    expect(draft?.checkout).toEqual({ mode: "local" });
  });
});

describe("a project on GitLab", () => {
  const onGitLab = item(5, {
    kind: "pull_request",
    host: "gitlab",
    url: "https://gitlab.com/acme/widgets/-/merge_requests/5",
  });

  it("is called what GitLab calls it, beside one of the same name on GitHub", () => {
    const html = list({
      projects: [
        project([item(5, { kind: "pull_request" })]),
        project([onGitLab], { host: "gitlab", openPullRequests: 80 }),
      ],
    });
    expect(html).toContain("merge request !5");
    expect(html).toContain("pull request #5");
    expect(html).toContain("80 open merge requests");
    expect(html).toContain("See all on GitLab");
  });
});
