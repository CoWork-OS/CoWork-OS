import { describe, expect, it } from "vitest";
import type { PullRequestStatus } from "../pull-request-follow-up";
import {
  commentOnlyReason,
  noPatchReason,
  placeComment,
  readPullRequestFiles,
  readPullRequestPage,
  reviewProblem,
  threadsOf,
  visibleCode,
  webAddress,
  type PullRequestFile,
} from "../pull-request-review";

const REF = {
  owner: "acme",
  repo: "widgets",
  number: 7,
  url: "https://github.com/acme/widgets/pull/7",
};
const HEAD = "a".repeat(40);
const author = (login: string, kind = "User") => ({ login, __typename: kind });
const note = (id: string, createdAt: string, body = "Text", more = {}) => ({
  id,
  body,
  createdAt,
  author: author("sam"),
  ...more,
});

const answer = (more: Record<string, unknown> = {}) => ({
  data: {
    repository: {
      pullRequest: {
        id: "PR_1",
        number: 7,
        url: REF.url,
        title: "Add widgets",
        body: "Why and how",
        state: "OPEN",
        headRefOid: HEAD,
        headRefName: "widgets",
        baseRefName: "main",
        createdAt: "2026-12-01T10:00:00Z",
        author: author("sam"),
        additions: 3,
        deletions: 1,
        changedFiles: 1,
        ...more,
      },
    },
  },
});

describe("one pull request as GitHub answers it", () => {
  it("is nothing without its id, its commit or itself", () => {
    for (const wrong of [
      null,
      {},
      { data: { repository: { pullRequest: null } } },
      answer({ id: "" }),
      answer({ headRefOid: "main" }),
      answer({ url: "https://github.com/acme/other/pull/7", number: 8 }),
    ])
      expect(readPullRequestPage(wrong, REF, 1)).toBeNull();
  });

  it("puts comments, reviews and line conversations in one order", () => {
    const thread = {
      id: "T1",
      path: "a.ts",
      line: 4,
      diffSide: "LEFT",
      viewerCanReply: true,
      first: { nodes: [{ diffHunk: "@@ -1,4 +1,3 @@\n one\n two\n three\n-four" }] },
      comments: {
        totalCount: 3,
        nodes: [
          note("n1", "2026-12-03T10:00:00Z"),
          note("mine", "2026-12-06T10:00:00Z", "Not sent", { state: "PENDING" }),
        ],
      },
    };
    const { page } = readPullRequestPage(
      answer({
        comments: { totalCount: 5, nodes: [note("c1", "2026-12-04T10:00:00Z")] },
        reviews: {
          nodes: [
            note("r0", "2026-12-03T10:00:00Z", "", { state: "COMMENTED" }),
            note("r1", "2026-12-02T10:00:00Z", "", { state: "APPROVED" }),
            note("r2", "2026-12-05T10:00:00Z", "Half done", { state: "PENDING" }),
          ],
        },
        reviewThreads: { nodes: [thread, { ...thread, id: "T2", comments: { nodes: [] } }] },
      }),
      REF,
      1,
    )!;
    expect(page.entries.map((entry) => entry.id)).toEqual(["r1", "T1", "c1"]);
    expect(page.leftOut.entries).toBe(4);
    const [first] = threadsOf(page);
    expect(first).toMatchObject({ side: "LEFT", line: 4, canReply: true, canResolve: false });
    expect(first.notes.map((one) => one.id)).toEqual(["n1"]);
    expect(first.excerpt).toBe("@@ -1 +1 @@\n one\n two\n three\n-four");
  });

  it("shows what failed before what passed, and links only to web addresses", () => {
    const run = (name: string, conclusion: string, detailsUrl = "https://example.com/1") => ({
      __typename: "CheckRun",
      name,
      status: conclusion ? "COMPLETED" : "QUEUED",
      conclusion,
      detailsUrl,
    });
    const { page } = readPullRequestPage(
      answer({
        statusCheckRollup: {
          contexts: {
            totalCount: 120,
            nodes: [
              run("types", "SUCCESS"),
              run("docs", ""),
              run("unit", "FAILURE", "javascript:alert(1)"),
              { __typename: "StatusContext", context: "deploy", state: "ERROR" },
            ],
          },
        },
      }),
      REF,
      1,
    )!;
    expect(page.checks.map(({ name, outcome }) => `${name} ${outcome}`)).toEqual([
      "unit failed",
      "deploy failed",
      "docs pending",
      "types passed",
    ]);
    expect(page.checks[0].url).toBeUndefined();
    expect(page.leftOut.checks).toBe(116);
  });
});

describe("the changed files", () => {
  const file = (filename: string, more = {}) => ({
    filename,
    status: "modified",
    additions: 1,
    deletions: 0,
    patch: "@@ -1 +1,2 @@\n a\n+b",
    contents_url: `https://api.github.com/repos/acme/widgets/contents/x?ref=${HEAD}`,
    ...more,
  });

  it("name the commit they belong to, except the removed ones", () => {
    const other = "b".repeat(40);
    const read = (...files: unknown[]) => readPullRequestFiles([files])?.heads;
    expect(read(file("a"), file("b"))).toEqual([HEAD]);
    expect(
      read(
        file("a"),
        file("b", { status: "removed", contents_url: `https://x.example/?ref=${other}` }),
      ),
    ).toEqual([HEAD]);
    expect(
      read(
        file("a", {
          contents_url: "",
          blob_url: `https://github.com/acme/widgets/blob/${other}/a`,
        }),
      ),
    ).toEqual([other]);
    expect(readPullRequestFiles([[file("a")], { message: "Not found" }])).toBeNull();
  });

  it("say why a file shows no lines", () => {
    const why = (more: Partial<PullRequestFile>) =>
      noPatchReason({
        path: "a",
        status: "modified",
        additions: 0,
        deletions: 0,
        lines: 0,
        ...more,
      });
    expect(why({ additions: 9000 })).toMatch(/too large/);
    expect(why({ status: "renamed", before: "b" })).toMatch(/Renamed/);
    expect(why({ status: "added" })).toMatch(/binary/);
  });
});

describe("where a comment belongs after a newer commit", () => {
  const patch = "@@ -1,3 +1,4 @@\n one\n+new\n two\n-three\n+three!";
  const at = (line: number, quote: string, side: "LEFT" | "RIGHT" = "RIGHT") =>
    placeComment(patch, { side, line, quote });

  it("stays, moves with its text, or has no place", () => {
    expect(at(2, "new")).toBe(2);
    expect(at(2, "two")).toBe(3);
    expect(at(3, "three", "LEFT")).toBe(3);
    expect(at(3, "three")).toBeUndefined();
    expect(at(9, "gone")).toBeUndefined();
    expect(placeComment(undefined, { side: "RIGHT", line: 1, quote: "one" })).toBeUndefined();
  });

  it("doesn't guess between two equal lines, or for an empty one", () => {
    const twice = "@@ -1 +1,5 @@\n a\n+}\n+x\n+}\n+";
    const place = (line: number, quote: string) =>
      placeComment(twice, { side: "RIGHT", line, quote });
    expect(place(9, "}")).toBeUndefined();
    expect(place(4, "}")).toBe(4);
    expect(place(9, "")).toBeUndefined();
  });
});

describe("what may be sent", () => {
  const page = (state: PullRequestStatus["state"] = "open", mine = false, unfinished = false) => ({
    mine,
    unfinished,
    status: { state } as PullRequestStatus,
  });
  const review = (event: "COMMENT" | "APPROVE" | "REQUEST_CHANGES", body = "", comments = 0) => ({
    event,
    body,
    comments: Array.from({ length: comments }, () => ({
      path: "a",
      line: 1,
      side: "RIGHT" as const,
      body: "x",
    })),
  });

  it("needs a text where nothing else says anything", () => {
    expect(reviewProblem(review("APPROVE"), page())).toBe("");
    expect(reviewProblem(review("COMMENT"), page())).toMatch(/Write a comment/);
    expect(reviewProblem(review("COMMENT", "", 1), page())).toBe("");
    expect(reviewProblem(review("REQUEST_CHANGES", " ", 1), page())).toMatch(/what should change/);
    expect(reviewProblem(review("COMMENT", "", 101), page())).toMatch(/at most 100/);
    expect(reviewProblem(review("COMMENT", "x".repeat(60_001)), page())).toMatch(/60,000/);
    expect(reviewProblem(review("APPROVE"), page("open", false, true))).toMatch(/unfinished/);
  });

  it("is only a comment on one's own, a merged or a closed pull request", () => {
    for (const only of [page("open", true), page("merged"), page("closed")]) {
      expect(commentOnlyReason(only)).toMatch(/only comment/);
      expect(reviewProblem(review("APPROVE"), only)).toMatch(/only comment/);
      expect(reviewProblem(review("COMMENT", "Hi"), only)).toBe("");
    }
  });
});

it("spells out characters that would reorder or break a line, and leaves the rest", () => {
  const at = (point: number) => String.fromCodePoint(point);
  expect(visibleCode(`if (admin${at(0x202e)} {${at(0x2066)}`)).toBe("if (admin[U+202E] {[U+2066]");
  expect(visibleCode(`a${at(0x2028)}b`)).toBe("a[U+2028]b");
  expect(visibleCode("שלום é 👩‍💻\t")).toBe("שלום é 👩‍💻\t");
  expect(webAddress("https://example.com/a b")).toBe("https://example.com/a%20b");
  for (const wrong of ["javascript:alert(1)", "file:///etc/hosts", "/relative", "cowork://x", 3])
    expect(webAddress(wrong)).toBeUndefined();
});
