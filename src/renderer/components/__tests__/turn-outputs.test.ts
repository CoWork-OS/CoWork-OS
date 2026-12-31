import { describe, expect, it } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import type { TaskEvent } from "../../../shared/types";
import {
  buildArtifactEventCoverage,
  buildWrittenFileResolver,
  collectTurnOutputSummaries,
  collectWrittenFilePaths,
  getFinishedTurnAutoOpen,
  isScratchOutputPath,
  pickTurnOutputToAutoOpen,
  stepTurnAutoOpenWatch,
  type TurnOutputSummary,
} from "../MainContent/turn-outputs";
import { FileChecks, TurnOutputsRow, describeTurnOutputs } from "../MainContent/TurnOutputsRow";
import { renderEventTitle } from "../MainContent/timeline-event-rendering";
import { TaskFilePrefixContext } from "../../utils/task-file-path";
import { buildMarkdownComponents } from "../markdown-components";

function makeEvent(
  id: string,
  type: TaskEvent["type"],
  payload: Record<string, unknown> = {},
): TaskEvent {
  return { id, taskId: "task-1", timestamp: 0, type, payload } as TaskEvent;
}

describe("shell outputs in an isolated task", () => {
  it("adds a committed export to the file row once, without trusting arbitrary paths or replacing a write", () => {
    const events = [
      makeEvent("first", "user_message"),
      makeEvent("edit", "file_created", { path: "export.mjs", existed: true }),
      makeEvent("ignore", "assistant_message", { committedPaths: ["invented.csv"] }),
      makeEvent("commit", "worktree_committed", {
        committedPaths: ["customer.csv", "export.mjs", "../x", "/a", ".cowork/internal.md", null],
      }),
    ];
    const turns = collectTurnOutputSummaries(events, {
      isTaskWorking: false,
      workspacePath: "/work",
    });
    expect(turns[0].files).toEqual([
      { path: "export.mjs", action: "updated" },
      { path: "customer.csv", action: "updated" },
    ]);
  });
});

describe("saved revision disclosures", () => {
  const review = {
    version: 1,
    path: "reports/order.csv",
    kind: "csv",
    sha256: "b".repeat(64),
    scope: "Line totals checked",
    findings: [],
    resolved: { sha256: "a".repeat(64), findings: [{ code: "csvMath", at: "Row 2" }] },
  } as const;
  const collect = (events: TaskEvent[]) =>
    collectTurnOutputSummaries(events, { isTaskWorking: false, workspacePath: "/work" });
  function base(report: unknown = review) {
    return [
      makeEvent("first", "user_message"),
      makeEvent("csv", "file_created", { path: "/work/reports/order.csv" }),
      makeEvent("other", "file_created", { path: "other/order.csv" }),
      makeEvent("done", "task_completed", { artifactReviews: [report] }),
    ];
  }
  it("binds only the written revision and renders the correction in past tense", () => {
    const [turn] = collect(base());
    expect(turn.files[0].review).toEqual(review);
    expect(turn.files[1].review).toBeUndefined();
    const row = renderToStaticMarkup(
      React.createElement(TurnOutputsRow, {
        files: turn.files,
        workspacePath: "/work",
        onOpenFile: () => {},
      }),
    );
    expect(row).toContain("Rechecked");
    expect(row).toContain('aria-expanded="false"');
    expect(row).not.toContain("Line totals checked");
    const detail = renderToStaticMarkup(
      React.createElement(FileChecks, {
        reviews: [turn.files[0].review!],
        fileCount: 2,
        id: "details",
      }),
    );
    expect(detail).toContain("Checks available for 1 of 2 files");
    expect(detail).toContain("Row 2 · The total now matches");
    expect(detail).not.toContain("disagrees");
    expect(detail).toContain("bbbbbbbb");
  });
  it("uses the last host digest even if a duplicate display artifact arrives before completion", () => {
    const events = base();
    events.splice(
      3,
      0,
      makeEvent("later", "file_modified", { path: review.path, sha256: "c".repeat(64) }),
      makeEvent("mirror", "artifact_created", { path: review.path }),
    );
    expect(collect(events)[0].files[0].review).toBeUndefined();
    events[3].payload.sha256 = review.sha256;
    expect(collect(events)[0].files[0].review).toEqual(review);
  });
  it("rejects completion from another run even if a project wrote identical bytes", () => {
    const events = base();
    events[1].payload.projectWrite = { sha256: review.sha256, taskRunId: "current" };
    events[3].payload.taskRunId = "previous";
    expect(collect(events)[0].files[0].review).toBeUndefined();
    events[3].payload.taskRunId = "current";
    expect(collect(events)[0].files[0].review).toEqual(review);
  });
  it("cannot revive a check by delivering completion after deletion or a move", () => {
    for (const late of [
      makeEvent("removed", "file_deleted", { path: review.path }),
      makeEvent("moved", "file_modified", { from: review.path, to: "elsewhere.csv" }),
    ]) {
      const events = base();
      events.splice(3, 0, late);
      expect(collect(events)[0].files.every((file) => !file.review)).toBe(true);
    }
  });
  it.each([{ part: "change", complete: true }, { complete: false }, { complete: true }])(
    "drops stale review after a later undo %o without removing a sibling",
    (undo) => {
      const events = base();
      events[3].payload.artifactReviews.push({ ...review, path: "other/order.csv" });
      events.push(
        makeEvent("second", "user_message"),
        makeEvent("new", "file_modified", { path: review.path }),
        makeEvent("undo", "turn_changes_undone", {
          turnKey: "first",
          files: ["/work/" + review.path],
          ...undo,
        }),
      );
      const [first, second] = collect(events);
      expect(first.files[0].review).toBeUndefined();
      expect(first.files[1].review?.path).toBe("other/order.csv");
      expect(second.files[0].review).toBeUndefined();
    },
  );
  it.each(["file_deleted", "file_modified", "file_created"] as const)(
    "does not carry a check past %s",
    (type) => {
      expect(
        collect([...base(), makeEvent("later", type, { path: "./" + review.path })])[0].files[0]
          .review,
      ).toBeUndefined();
    },
  );
  it("ignores malformed and ambiguous records and never borrows a different turn's checks", () => {
    for (const bad of [
      null,
      { ...review, version: 2 },
      { ...review, sha256: "bad" },
      { ...review, findings: [{ code: "toString" }] },
      { ...review, resolved: { ...review.resolved, sha256: review.sha256 } },
      { ...review, limit: "sample" },
      { ...review, path: "order.csv" },
    ])
      expect(collect(base(bad))[0].files[0].review).toBeUndefined();
    const turns = collect([
      ...base(),
      makeEvent("other-turn", "user_message"),
      makeEvent("again", "file_modified", { path: review.path }),
    ]);
    expect(turns[0].files[0].review).toBeDefined();
    expect(turns[1].files[0].review).toBeUndefined();
  });
});

describe("collectTurnOutputSummaries", () => {
  it("merges workspace aliases without merging another folder's output or undo", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("new", "file_created", { path: "out/report.docx" }),
      makeEvent("alias", "file_modified", { path: "/work/out/report.docx" }),
      makeEvent("other", "file_created", { path: "/other/out/report.docx" }),
    ];
    const options = { isTaskWorking: false, workspacePath: "/work" };
    expect(collectWrittenFilePaths(events, "/work")).toEqual([
      "out/report.docx",
      "/other/out/report.docx",
    ]);
    expect(collectTurnOutputSummaries(events, options)[0].files).toEqual([
      { path: "out/report.docx", action: "created" },
      { path: "/other/out/report.docx", action: "created" },
    ]);
    events.push(
      makeEvent("undo", "turn_changes_undone", {
        turnKey: "prompt",
        files: ["/work/out/report.docx"],
        part: "file",
      }),
    );
    expect(collectTurnOutputSummaries(events, options)[0].files).toEqual([
      { path: "/other/out/report.docx", action: "created" },
    ]);
  });

  it("gives each finished turn one summary of the files it created", () => {
    const events = [
      makeEvent("prompt", "user_message", { message: "Make a report" }),
      makeEvent("doc", "file_created", { path: "out/report.docx" }),
      makeEvent("doc-again", "artifact_created", { path: "/work/out/report.docx" }),
      makeEvent("answer", "assistant_message", { message: "Done: out/report.docx" }),
      makeEvent("follow-up", "user_message", { message: "Add a sheet" }),
      makeEvent("sheet", "file_created", { path: "out/data.xlsx" }),
      makeEvent("answer-2", "assistant_message", { message: "Added out/data.xlsx" }),
    ];

    expect(collectTurnOutputSummaries(events, { isTaskWorking: false })).toEqual([
      {
        key: "prompt",
        changeKey: "prompt",
        files: [{ path: "out/report.docx", action: "created" }],
        commandCount: 0,
        startIndex: 0,
        endIndex: 3,
      },
      {
        key: "follow-up",
        changeKey: "follow-up",
        files: [{ path: "out/data.xlsx", action: "created" }],
        commandCount: 0,
        startIndex: 4,
        endIndex: 6,
      },
    ]);
  });

  it("drops a file Review removed or reverted from its turn's line, but not a reverted change", () => {
    const events = [
      makeEvent("prompt", "user_message", { message: "Write the notes and the page" }),
      makeEvent("notes", "file_created", { path: "/work/release-notes.md" }),
      makeEvent("page", "file_created", { path: "/work/index.html" }),
      makeEvent("readme", "file_modified", { path: "/work/README.md" }),
      makeEvent("answer", "assistant_message", { message: "Done" }),
      makeEvent("remove", "turn_changes_undone", {
        turnKey: "prompt",
        files: ["release-notes.md"],
        complete: true,
        part: "file",
      }),
      makeEvent("hunk", "turn_changes_undone", {
        turnKey: "prompt",
        files: ["index.html"],
        complete: true,
        part: "change",
      }),
      makeEvent("other-turn", "turn_changes_undone", {
        turnKey: "someone-else",
        files: ["README.md"],
        complete: true,
        part: "file",
      }),
    ];

    expect(collectTurnOutputSummaries(events, { isTaskWorking: false })[0].files).toEqual([
      { path: "/work/index.html", action: "created" },
      { path: "/work/README.md", action: "updated" },
    ]);

    const allRemoved = [
      ...events,
      makeEvent("remove-page", "turn_changes_undone", {
        turnKey: "prompt",
        files: ["index.html"],
        part: "file",
      }),
      makeEvent("revert-readme", "turn_changes_undone", {
        turnKey: "prompt",
        files: ["README.md"],
        part: "file",
      }),
    ];
    expect(collectTurnOutputSummaries(allRemoved, { isTaskWorking: false })).toEqual([]);
  });

  it("leaves the running turn without a summary so the line never moves mid-turn", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("doc", "file_created", { path: "report.md" }),
      makeEvent("follow-up", "user_message"),
      makeEvent("sheet", "file_created", { path: "data.xlsx" }),
    ];

    expect(
      collectTurnOutputSummaries(events, { isTaskWorking: true }).map((summary) => summary.key),
    ).toEqual(["prompt"]);
  });

  it("does not list files a turn only mentioned in prose", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("answer", "assistant_message", {
        message: "I read input/brief.docx and planned out/report.pptx.",
      }),
    ];

    expect(collectTurnOutputSummaries(events, { isTaskWorking: false })).toEqual([]);
  });

  it("lists new files first, then edited ones", () => {
    const editOnly = [
      makeEvent("prompt", "user_message"),
      makeEvent("edit", "file_modified", { path: "budget.xlsx" }),
    ];
    const createAndEdit = [
      makeEvent("prompt", "user_message"),
      makeEvent("edit", "file_modified", { path: "budget.xlsx" }),
      makeEvent("new", "file_created", { path: "summary.md" }),
    ];

    expect(collectTurnOutputSummaries(editOnly, { isTaskWorking: false })[0].files).toEqual([
      { path: "budget.xlsx", action: "updated" },
    ]);
    expect(collectTurnOutputSummaries(createAndEdit, { isTaskWorking: false })[0].files).toEqual([
      { path: "summary.md", action: "created" },
      { path: "budget.xlsx", action: "updated" },
    ]);
  });

  it("reads an overwrite of an existing file as an edit", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("edit", "file_created", { path: "index.html", existed: true }),
      makeEvent("new", "file_created", { path: "notes.md" }),
      makeEvent("again", "file_modified", { path: "notes.md" }),
    ];
    expect(collectTurnOutputSummaries(events, { isTaskWorking: false })[0].files).toEqual([
      { path: "notes.md", action: "created" },
      { path: "index.html", action: "updated" },
    ]);
  });

  it("treats canonical file-modified events as updates in a follow-up", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("create", "timeline_artifact_emitted", {
        legacyType: "file_created",
        path: "workshop-actions.md",
      }),
      makeEvent("follow-up", "timeline_step_updated", { legacyType: "user_message" }),
      makeEvent("edit", "timeline_artifact_emitted", {
        legacyType: "file_modified",
        path: "workshop-actions.md",
      }),
      makeEvent("answer", "assistant_message"),
    ];

    const summaries = collectTurnOutputSummaries(events, { isTaskWorking: false });
    expect(summaries.map(({ files }) => files)).toEqual([
      [{ path: "workshop-actions.md", action: "created" }],
      [{ path: "workshop-actions.md", action: "updated" }],
    ]);
    expect(describeTurnOutputs(summaries[1].files)).toBe("Updated 1 file");
    expect(getFinishedTurnAutoOpen(events, new Set())).toBeNull();
  });

  it("skips directories and the agent's scratch files", () => {
    const events = [
      makeEvent("prompt", "user_message"),
      makeEvent("dir", "file_created", { path: "out", type: "directory" }),
      makeEvent("tmp", "file_created", { path: "/tmp/build_report.py" }),
      makeEvent("scratch", "file_created", { path: ".cowork/notes/plan.md" }),
      makeEvent("lock", "file_created", { path: "out/~$report.docx" }),
      makeEvent("real", "file_created", { path: "out/report.docx" }),
    ];

    expect(collectTurnOutputSummaries(events, { isTaskWorking: false })[0].files).toEqual([
      { path: "out/report.docx", action: "created" },
    ]);
  });
});

describe("pickTurnOutputToAutoOpen", () => {
  const turn = (files: TurnOutputSummary["files"]): TurnOutputSummary => ({
    key: "turn",
    changeKey: "turn",
    files,
    commandCount: 0,
    startIndex: 0,
    endIndex: 1,
  });

  it("opens the turn's one new file that has a side-panel viewer", () => {
    expect(
      pickTurnOutputToAutoOpen(
        turn([
          { path: "build.py", action: "created" },
          { path: "out/report.docx", action: "created" },
        ]),
      ),
    ).toBe("out/report.docx");
  });

  it("opens nothing for edits, several viewable files, or files without a viewer", () => {
    expect(pickTurnOutputToAutoOpen(turn([{ path: "budget.xlsx", action: "updated" }]))).toBeNull();
    expect(
      pickTurnOutputToAutoOpen(
        turn([
          { path: "report.docx", action: "created" },
          { path: "deck.pptx", action: "created" },
        ]),
      ),
    ).toBeNull();
    expect(pickTurnOutputToAutoOpen(turn([{ path: "chart.png", action: "created" }]))).toBeNull();
  });
});

describe("getFinishedTurnAutoOpen", () => {
  const events = [
    makeEvent("prompt", "user_message"),
    makeEvent("doc", "file_created", { path: "brief.docx" }),
    makeEvent("follow-up", "user_message"),
    makeEvent("sheet", "file_created", { path: "data.xlsx" }),
    makeEvent("answer", "assistant_message", { message: "Done" }),
  ];

  it("targets the final turn's file, once", () => {
    expect(getFinishedTurnAutoOpen(events, new Set())).toEqual({
      turnKey: "follow-up",
      path: "data.xlsx",
    });
    expect(getFinishedTurnAutoOpen(events, new Set(["follow-up"]))).toBeNull();
  });

  it("does not reach back to an earlier turn when the final turn wrote nothing", () => {
    const quietFollowUp = [
      ...events.slice(0, 2),
      makeEvent("question", "user_message", { message: "What changed?" }),
      makeEvent("reply", "assistant_message", { message: "Nothing." }),
    ];
    expect(getFinishedTurnAutoOpen(quietFollowUp, new Set())).toBeNull();
  });
});

describe("isScratchOutputPath", () => {
  it("keeps workspace deliverables and drops temp and tool directories", () => {
    expect(isScratchOutputPath("reports/q3.pptx")).toBe(false);
    expect(isScratchOutputPath("/Users/alex/project/report.md")).toBe(false);
    expect(isScratchOutputPath("/private/var/folders/x/y/out.csv")).toBe(true);
    expect(isScratchOutputPath("node_modules/pkg/index.js")).toBe(true);
    expect(isScratchOutputPath("tmp/render.html")).toBe(true);
  });
});

describe("buildWrittenFileResolver", () => {
  const events = [
    makeEvent("a", "file_created", { path: "/work/out/report.docx" }),
    makeEvent("b", "file_created", { path: "/work/a/notes.md" }),
    makeEvent("c", "file_created", { path: "/work/b/notes.md" }),
    makeEvent("d", "file_modified", { path: "budget.xlsx" }),
  ];
  const resolve = buildWrittenFileResolver(collectWrittenFilePaths(events));

  it("matches written files by full path, path suffix or unique name", () => {
    expect(resolve("/work/out/report.docx")).toBe("/work/out/report.docx");
    expect(resolve("out/report.docx")).toBe("/work/out/report.docx");
    expect(resolve("report.docx")).toBe("/work/out/report.docx");
    expect(resolve("./budget.xlsx")).toBe("budget.xlsx");
  });

  it("ignores ambiguous names, unknown files and code", () => {
    expect(resolve("notes.md")).toBeNull();
    expect(resolve("a/notes.md")).toBe("/work/a/notes.md");
    expect(resolve("missing.docx")).toBeNull();
    expect(resolve("npm run build")).toBeNull();
  });

  it("allows spaces in a known filename and normalizes Windows separators", () => {
    const path = "C:\\work\\Q2 report\\April sales.csv";
    const lookup = buildWrittenFileResolver([path]);
    expect(lookup("April sales.csv")).toBe(path);
    expect(lookup("Q2 report/April sales.csv")).toBe(path);
    expect(lookup("April\nsales.csv")).toBeNull();
    expect(lookup("See April sales.csv")).toBeNull();
  });

  it("does not guess between duplicate basenames, case variants or matching folder suffixes", () => {
    const lookup = buildWrittenFileResolver([
      "notes.md",
      "/one/Q2/notes.md",
      "/two/Q2/notes.md",
      "/draft.md",
      "/DRAFT.md",
    ]);
    expect(lookup("notes.md")).toBeNull();
    expect(lookup("Q2/notes.md")).toBeNull();
    expect(lookup("/one/Q2/notes.md")).toBe("/one/Q2/notes.md");
    expect(lookup("/draft.md")).toBeNull();
  });
});

describe("buildArtifactEventCoverage", () => {
  it("hides an emitted artifact whose file write is already in the stream", () => {
    const write = makeEvent("write", "file_created", { path: "/work/report.md" });
    const artifact = makeEvent("artifact", "timeline_artifact_emitted", { path: "report.md" });
    const lone = makeEvent("lone", "artifact_created", { path: "deck.pptx" });

    const covered = buildArtifactEventCoverage([write, artifact, lone]);
    expect(covered(artifact)).toBe(true);
    expect(covered(lone)).toBe(false);
    expect(covered(write)).toBe(false);
  });

  it("distinguishes different directories while matching relative paths and rename targets", () => {
    const covered = buildArtifactEventCoverage([
      makeEvent("write", "file_created", { path: "/work/docs/report.md" }),
      makeEvent("rename", "file_modified", { to: "other\\report.md" }),
    ]);
    const artifact = (path: string) => makeEvent("a", "artifact_created", { path });
    expect(covered(artifact("./docs/report.md"))).toBe(true);
    expect(covered(artifact("/work/other/report.md"))).toBe(true);
    expect(covered(artifact("archive/report.md"))).toBe(false);
    expect(covered(artifact("/another/docs/report.md"))).toBe(false);
  });

  it("does not treat a canonical modification as a redundant artifact", () => {
    const edit = makeEvent("edit", "timeline_artifact_emitted", {
      legacyType: "file_modified",
      path: "report.md",
    });
    const earlierWrite = makeEvent("write", "file_created", { path: "report.md" });
    expect(buildArtifactEventCoverage([earlierWrite, edit])(edit)).toBe(false);
    const title = renderToStaticMarkup(
      React.createElement(React.Fragment, null, renderEventTitle(edit)),
    );
    expect(title).toContain("Updated:");
    expect(title).not.toContain("Created:");
  });
});

describe("TurnOutputsRow", () => {
  it("shows a count, at most three files and the rest as a remainder", () => {
    const files = ["a.docx", "b.xlsx", "c.pptx", "d.md"].map((path) => ({
      path,
      action: "created" as const,
    }));
    const markup = renderToStaticMarkup(
      React.createElement(TurnOutputsRow, {
        files,
        workspacePath: "/work",
        onOpenFile: () => undefined,
        onViewAll: () => undefined,
      }),
    );

    expect(markup).toContain("Created 4 files");
    expect(markup).toContain("a.docx");
    expect(markup).toContain("c.pptx");
    expect(markup).not.toContain("d.md");
    expect(markup).toContain("+1 more");
    expect(markup).toContain('class="turn-outputs-more" aria-expanded="false"');
    // The session list is under "…", so the line stays about this turn's files.
    expect(markup).toContain('aria-label="More file actions"');
    expect(markup).not.toContain("Session files");
  });

  // Live 2026-12-28: a one-file turn in a worktree said "Review 1 file" and "Undo 1 file" and hid
  // its line counts, because the journal's path names the checkout and the event's does not.
  it("counts a worktree session's file as recorded, whichever way its path is written", () => {
    const render = (prefix: string, displayPath: string) =>
      renderToStaticMarkup(
        React.createElement(
          TaskFilePrefixContext.Provider,
          { value: prefix },
          React.createElement(TurnOutputsRow, {
            files: [{ path: "proposal.md", action: "created" as const }],
            workspacePath: "/work",
            onOpenFile: () => undefined,
            onUndo: async () => ({ ok: true }) as never,
            changeSet: {
              turnKey: "turn-1",
              canUndo: true,
              files: [
                {
                  path: `/work/${displayPath}`,
                  displayPath,
                  kind: "created",
                  added: 12,
                  removed: 0,
                },
              ],
            } as never,
          }),
        ),
      );
    const covered = render(".cowork-worktrees/t1/", ".cowork-worktrees/t1/proposal.md");
    expect(covered).toContain("+12");
    expect(covered).not.toContain("Undo 1 file");
    const other = render(".cowork-worktrees/t1/", ".cowork-worktrees/t1/other.md");
    expect(other).not.toContain("+12");
    expect(other).toContain("Undo 1 file");
  });

  it("keeps a check that found something in view and a clean one under the menu", () => {
    const render = (review: Record<string, unknown>) =>
      renderToStaticMarkup(
        React.createElement(TurnOutputsRow, {
          files: [
            {
              path: "a.csv",
              action: "created" as const,
              review: { path: "a.csv", scope: "Checked", findings: [], ...review } as never,
            },
          ],
          workspacePath: "/work",
          onOpenFile: () => undefined,
        }),
      );
    expect(render({})).not.toContain("turn-check-toggle");
    expect(render({})).toContain('aria-label="More file actions"');
    expect(render({ limit: "size" })).toContain("turn-check-toggle");
  });

  it("distinguishes a visible file from a same-name output behind the disclosure", () => {
    const files = ["March/Notes.md", "data.csv", "report.docx", "April/Notes.md"].map((path) => ({
      path,
      action: "created" as const,
    }));
    const markup = renderToStaticMarkup(
      React.createElement(TurnOutputsRow, {
        files,
        workspacePath: "/work",
        onOpenFile: () => undefined,
      }),
    );
    expect(markup).toContain(">March/Notes.md<");
    expect(markup).not.toContain("April/Notes.md");
  });

  it("describes edit-only turns as updates", () => {
    expect(describeTurnOutputs([{ path: "budget.xlsx", action: "updated" }])).toBe(
      "Updated 1 file",
    );
  });

  it("describes a turn that made and edited files as changes", () => {
    expect(
      describeTurnOutputs([
        { path: "index.html", action: "updated" },
        { path: "notes.md", action: "created" },
      ]),
    ).toBe("Changed 2 files");
  });
});

describe("inline code file chips", () => {
  const render = (markdown: string) =>
    renderToStaticMarkup(
      React.createElement(
        ReactMarkdown,
        {
          components: buildMarkdownComponents({
            workspacePath: "/work",
            onOpenViewer: () => undefined,
            resolveInlineCodeFilePath: (text) =>
              text === "report.docx" ? "out/report.docx" : null,
          }),
        },
        markdown,
      ),
    );

  it("turns a written file named in inline code into an openable chip", () => {
    const markup = render("Saved `report.docx` for you.");
    expect(markup).toContain('class="clickable-file-path"');
    expect(markup).toContain('href="out/report.docx"');
  });

  it("leaves other inline code and code inside links alone", () => {
    expect(render("Run `npm test`.")).not.toContain("clickable-file-path");
    const linked = render("[`report.docx`](out/report.docx)");
    expect(linked.match(/clickable-file-path"/g)).toHaveLength(1);
  });
});

describe("stepTurnAutoOpenWatch", () => {
  type Seen = Parameters<typeof stepTurnAutoOpenWatch>[1];
  const run = (states: Seen[]) => {
    let watching: string | null = null;
    return states.map((state) => {
      const step = stepTurnAutoOpenWatch(watching, state);
      watching = step.watching;
      return step.turnEnded;
    });
  };

  it("waits through a pause for approval and opens when the turn ends", () => {
    expect(
      run([
        { id: "t1", working: true, status: "executing" },
        // The pause event stops the work before the task's status catches up.
        { id: "t1", working: false, status: "executing" },
        { id: "t1", working: false, status: "paused" },
        { id: "t1", working: true, status: "executing" },
        { id: "t1", working: false, status: "completed" },
      ]),
    ).toEqual([false, false, false, false, true]);
  });

  it("never opens for a turn still waiting on the user", () => {
    for (const status of ["paused", "blocked", "interrupted"] as const) {
      expect(
        run([
          { id: "t1", working: true, status: "executing" },
          { id: "t1", working: false, status },
        ]),
      ).toEqual([false, false]);
    }
  });

  it("opens once when a watched turn finishes, and not for another task shown later", () => {
    expect(
      run([
        { id: "t1", working: true, status: "executing" },
        { id: "t1", working: false, status: "completed" },
        { id: "t1", working: false, status: "completed" },
      ]),
    ).toEqual([false, true, false]);
    expect(
      run([
        { id: "t1", working: true, status: "executing" },
        { id: "t1", working: false, status: "paused" },
        { id: "t2", working: false, status: "completed" },
        { id: "t1", working: false, status: "completed" },
      ]),
    ).toEqual([false, false, false, false]);
  });
});
