/**
 * Tests for sidebar pinning/visibility helper functions
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../../shared/types";
import { capitalizeSidebarSessionTitle } from "../utils/sidebar-title";
import {
  buildSidebarVirtualRows,
  compareTasksByPinAndRecency,
  countHiddenFailedSessions,
  createTaskTreeSearch,
  filterTaskTreeBySearch,
  flattenVisibleTaskRows,
  getSidebarDateGroup,
  getSidebarRecencyBucket,
  getSidebarSessionTitle,
  isActiveSessionStatus,
  isAutomatedSession,
  isAwaitingSessionStatus,
  isUserCreatedBotRole,
  normalizeSidebarSessionSearch,
  shouldShowTaskInSidebarSessions,
  shouldShowRootTaskInSidebar,
  type TaskTreeNode,
} from "../components/Sidebar";

const createTask = (overrides: Partial<Task>): Task => {
  const createdAt = overrides.createdAt ?? 1700000000000;
  const updatedAt = overrides.updatedAt ?? createdAt;
  return {
    id: `task-${Math.random().toString(36).slice(2, 9)}`,
    title: "Test Task",
    prompt: "Do this task",
    status: "pending",
    workspaceId: "workspace-1",
    createdAt,
    updatedAt,
    ...overrides,
  };
};

afterEach(() => {
  vi.useRealTimers();
});

describe("compareTasksByPinAndRecency", () => {
  it("sorts pinned tasks before unpinned tasks", () => {
    const tasks = [
      createTask({ id: "unpinned-old", createdAt: 1, pinned: false }),
      createTask({ id: "pinned-old", createdAt: 2, pinned: true }),
      createTask({ id: "unpinned-new", createdAt: 3, pinned: false }),
      createTask({ id: "pinned-new", createdAt: 4, pinned: true }),
    ];

    const sorted = tasks.sort(compareTasksByPinAndRecency).map((task) => task.id);
    expect(sorted).toEqual(["pinned-new", "pinned-old", "unpinned-new", "unpinned-old"]);
  });

  it("sorts by latest activity within pinned groups", () => {
    const tasks = [
      createTask({ id: "newer-created", createdAt: 20, updatedAt: 20 }),
      createTask({ id: "older-recently-active", createdAt: 10, updatedAt: 30 }),
    ];

    const sorted = tasks.sort(compareTasksByPinAndRecency).map((task) => task.id);
    expect(sorted).toEqual(["older-recently-active", "newer-created"]);
  });
});

describe("getSidebarDateGroup", () => {
  it("labels pinned sessions separately from date groups", () => {
    const now = new Date("2026-04-24T12:00:00.000Z");
    const createdAt = new Date("2026-03-24T12:00:00.000Z").getTime();

    expect(getSidebarDateGroup({ createdAt, pinned: true }, now)).toBe("Pinned");
    expect(getSidebarDateGroup({ createdAt, pinned: false }, now)).toBe("Earlier");
  });
});

describe("shouldShowRootTaskInSidebar", () => {
  it("hides failed/cancelled roots in focused mode by default", () => {
    const task = createTask({ status: "failed" });
    const visible = shouldShowRootTaskInSidebar(task, "focused", false);
    expect(visible).toBe(false);
  });

  it("shows failed/cancelled focused roots when show failed is enabled", () => {
    const task = createTask({ status: "failed" });
    const visible = shouldShowRootTaskInSidebar(task, "focused", true);
    expect(visible).toBe(true);
  });

  it("keeps pinned failed/cancelled roots visible in focused mode", () => {
    const task = createTask({ status: "failed", pinned: true });
    const visible = shouldShowRootTaskInSidebar(task, "focused", false);
    expect(visible).toBe(true);
  });

  it("shows failed root when a descendant is pinned in focused mode", () => {
    const visible = shouldShowRootTaskInSidebar(
      createTask({ id: "failed-root", status: "failed" }),
      "focused",
      false,
      true,
    );
    expect(visible).toBe(true);
  });

  it("shows non-failed roots in focused mode", () => {
    const task = createTask({ status: "completed" });
    const visible = shouldShowRootTaskInSidebar(task, "focused", false);
    expect(visible).toBe(true);
  });

  it("always shows all roots in full mode", () => {
    const task = createTask({ status: "failed" });
    const visible = shouldShowRootTaskInSidebar(task, "full", false);
    expect(visible).toBe(true);
  });
});

describe("isUserCreatedBotRole", () => {
  it("keeps only active user-created roles out of the built-in roster", () => {
    expect(isUserCreatedBotRole({ isActive: true, isSystem: false, roleKind: "custom" })).toBe(
      true,
    );
    expect(isUserCreatedBotRole({ isActive: true, isSystem: true, roleKind: "custom" })).toBe(
      false,
    );
    expect(
      isUserCreatedBotRole({ isActive: true, isSystem: false, roleKind: "persona_template" }),
    ).toBe(false);
    expect(
      isUserCreatedBotRole({
        isActive: true,
        isSystem: false,
        roleKind: "custom",
        sourceTemplateId: "template-1",
      }),
    ).toBe(false);
  });
});

describe("countHiddenFailedSessions", () => {
  it("ignores remote-device shadow tasks", () => {
    const tasks = [
      createTask({ id: "remote-failed", status: "failed", targetNodeId: "node-1" }),
      createTask({ id: "local-failed", status: "failed" }),
    ];

    const count = countHiddenFailedSessions(tasks, "focused");
    expect(count).toBe(1);
  });

  it("counts only hidden root failed/cancelled unpinned sessions", () => {
    const tasks = [
      createTask({ id: "pinned-failed-root", status: "failed", pinned: true }),
      createTask({ id: "failed-root", status: "failed", pinned: false }),
      createTask({ id: "cancelled-root", status: "cancelled", pinned: false }),
      createTask({
        id: "failed-child",
        status: "failed",
        parentTaskId: "failed-root",
        pinned: false,
      }),
      createTask({ id: "executing-root", status: "executing" }),
    ];

    const count = countHiddenFailedSessions(tasks, "focused");
    expect(count).toBe(2);
  });

  it("does not count hidden failed roots that have pinned descendants", () => {
    const tasks = [
      createTask({
        id: "failed-root-with-pinned-child",
        status: "failed",
        pinned: false,
        parentTaskId: undefined,
      }),
      createTask({
        id: "failed-child-pinned",
        status: "failed",
        pinned: true,
        parentTaskId: "failed-root-with-pinned-child",
      }),
    ];

    const count = countHiddenFailedSessions(tasks, "focused");
    expect(count).toBe(0);
  });

  it("returns zero in full mode", () => {
    const tasks = [createTask({ id: "failed-root", status: "failed" })];
    const count = countHiddenFailedSessions(tasks, "full");
    expect(count).toBe(0);
  });
});

describe("flattenVisibleTaskRows", () => {
  it("returns depth-first visible rows while preserving root numbering", () => {
    const tree = [
      {
        task: createTask({ id: "root-1" }),
        children: [
          { task: createTask({ id: "child-1", parentTaskId: "root-1" }), children: [] },
          { task: createTask({ id: "child-2", parentTaskId: "root-1" }), children: [] },
        ],
      },
      {
        task: createTask({ id: "root-2" }),
        children: [{ task: createTask({ id: "child-3", parentTaskId: "root-2" }), children: [] }],
      },
    ];

    const rows = flattenVisibleTaskRows(tree, new Set());

    expect(rows.map((row) => [row.node.task.id, row.depth, row.isLast])).toEqual([
      ["root-1", 0, false],
      ["child-1", 1, false],
      ["child-2", 1, true],
      ["root-2", 0, true],
      ["child-3", 1, true],
    ]);
  });

  it("omits descendants of collapsed rows", () => {
    const tree = [
      {
        task: createTask({ id: "root-1" }),
        children: [{ task: createTask({ id: "child-1", parentTaskId: "root-1" }), children: [] }],
      },
    ];

    const rows = flattenVisibleTaskRows(tree, new Set(["root-1"]));

    expect(rows.map((row) => row.node.task.id)).toEqual(["root-1"]);
  });
});

describe("buildSidebarVirtualRows", () => {
  it("adds date headers only before root task groups in focused mode", () => {
    const now = new Date("2026-05-25T12:00:00.000Z");
    const today = now.getTime() - 60_000;
    const older = now.getTime() - 10 * 24 * 60 * 60 * 1000;
    const tree = [
      {
        task: createTask({ id: "pinned-root", pinned: true, createdAt: older }),
        children: [
          {
            task: createTask({ id: "pinned-child", parentTaskId: "pinned-root", createdAt: today }),
            children: [],
          },
        ],
      },
      {
        task: createTask({ id: "today-root", createdAt: today }),
        children: [],
      },
    ];
    const taskRows = flattenVisibleTaskRows(tree, new Set());

    const rows = buildSidebarVirtualRows(taskRows, { showDateHeaders: true, now });

    expect(
      rows.map((row) =>
        row.kind === "date-header"
          ? `header:${row.label}`
          : row.kind === "task"
            ? `task:${row.row.node.task.id}`
            : row.kind,
      ),
    ).toEqual([
      "header:Pinned",
      "task:pinned-root",
      "task:pinned-child",
      "header:Today",
      "task:today-root",
    ]);
  });

  it("keeps full mode rows header-free for dense virtualization", () => {
    const taskRows = flattenVisibleTaskRows(
      [{ task: createTask({ id: "root-1", pinned: true }), children: [] }],
      new Set(),
    );

    const rows = buildSidebarVirtualRows(taskRows, { showDateHeaders: false });

    expect(rows).toEqual([{ kind: "task", row: taskRows[0], section: "user" }]);
  });
});

describe("normalizeSidebarSessionSearch", () => {
  it("normalizes case and repeated whitespace", () => {
    expect(normalizeSidebarSessionSearch("  Draft   Launch Plan  ")).toBe("draft launch plan");
  });
});

describe("capitalizeSidebarSessionTitle", () => {
  it("capitalizes a lower-case session title", () => {
    expect(capitalizeSidebarSessionTitle("create a sample spreadsheet")).toBe(
      "Create a sample spreadsheet",
    );
  });

  it("keeps already-capitalized and acronym-leading titles unchanged", () => {
    expect(capitalizeSidebarSessionTitle("VPN setup")).toBe("VPN setup");
    expect(capitalizeSidebarSessionTitle("@light · First light")).toBe("@light · First light");
  });
});

describe("getSidebarSessionTitle", () => {
  it.each([
    ["Review [the report](https://example.org/report) today", "Review the report today"],
    ["[X.com/author/status](https://x.com/author/status/123…", "X.com/author/status"],
    ["Check [draft] (internal)", "Check [draft] (internal)"],
  ])("presents the readable session label for %s", (title, expected) => {
    expect(getSidebarSessionTitle({ task: createTask({ title }) })).toBe(expected);
  });

  it("uses a meaningful task title when present", () => {
    const title = getSidebarSessionTitle({
      task: createTask({ title: "Draft launch plan", prompt: "Fallback prompt" }),
    });

    expect(title).toBe("Draft launch plan");
  });

  it("falls back to the user prompt when the task title is blank", () => {
    const title = getSidebarSessionTitle({
      task: createTask({
        title: "   ",
        userPrompt: "Summarize the enterprise renewal risks",
        prompt: "Decorated prompt",
      }),
    });

    expect(title).toBe("Summarize the enterprise renewal risks");
  });

  it("replaces generic session titles with a useful prompt preview", () => {
    const title = getSidebarSessionTitle({
      task: createTask({
        title: "New Session",
        rawPrompt: "System context\n\nUser request:\nCreate a customer follow-up checklist",
      }),
    });

    expect(title).toBe("Create a customer follow-up checklist");
  });

  it("capitalizes lower-case sidebar titles for display", () => {
    const title = getSidebarSessionTitle({
      task: createTask({ title: "go to llmwizard.com and test", prompt: "Fallback prompt" }),
    });

    expect(title).toBe("Go to llmwizard.com and test");
  });

  it("removes persisted truncation suffixes from session titles", () => {
    const title = getSidebarSessionTitle({
      task: createTask({ title: "Check coworkosapp.com and summary..." }),
    });

    expect(title).toBe("Check coworkosapp.com and summary");
  });

  it("ends a title that was cut inside a word on a whole word, and says it goes on", () => {
    const prompt =
      "compare the three venues on price, capacity and travel time and recommend one for the workshop";
    const title = `${prompt.slice(0, 50)}...`;
    const expected = "Compare the three venues on price, capacity and travel time and…";

    expect(getSidebarSessionTitle({ task: createTask({ title, prompt }) })).toBe(expected);
    expect(
      getSidebarSessionTitle({
        task: createTask({ title, prompt: "", sidebarPromptPreview: prompt }),
      }),
    ).toBe(expected);
    expect(getSidebarSessionTitle({ task: createTask({ title: expected, prompt }) })).toBe(
      expected,
    );
  });

  it("leaves the attachment block out of the title, also when the title was cut inside it", () => {
    const titled = (title: string, prompt = title) =>
      getSidebarSessionTitle({ task: createTask({ title, prompt }) });
    const block = "Attachments saved to workspace:\n- image: .cowork/inbox/photo.png";

    expect(titled(`Describe this image\n\n${block}`)).toBe("Describe this image");
    expect(titled("Describe this image\n\nAttachments saved to workspa...")).toBe(
      "Describe this image",
    );
    expect(titled("Compare plans\nAttachments are listed below...")).toBe(
      "Compare plans Attachments are listed below",
    );
    expect(titled(block)).toBe("Attached files");
  });

  it("derives readable titles from slash command task titles", () => {
    const title = getSidebarSessionTitle({
      task: createTask({
        title: "/litigation-legal-demand-intake unpaid invoices acme logistics",
        prompt: "/litigation-legal-demand-intake unpaid invoices acme logistics",
      }),
    });

    expect(title).toBe("Litigation Demand Intake: unpaid invoices acme logistics");
  });

  it("falls back to slash prompt context for older truncated slash titles", () => {
    const title = getSidebarSessionTitle({
      task: createTask({
        title: "Run...",
        prompt: "/privacy-legal-dpa-review acme processor terms",
      }),
    });

    expect(title).toBe("Privacy DPA Review: acme processor terms");
  });
});

describe("filterTaskTreeBySearch", () => {
  it("searches children lazily and refreshes the same ID in a new tree", () => {
    const child = { task: createTask({ id: "child", title: "Budget" }), children: [] };
    const task = createTask({ id: "root", title: "Release", sidebarPromptPreview: "Old preview" });
    const tree = [{ task, children: [child] }];
    const search = createTaskTreeSearch(tree);
    expect(search("   ")).toBe(tree);
    expect(search("release")[0]).toBe(tree[0]);
    expect(search("budget")[0].children).toEqual([child]);
    expect(search("old preview")).toHaveLength(1);
    const fresh = createTaskTreeSearch([
      { task: { ...task, sidebarPromptPreview: "Updated preview" }, children: [] },
    ]);
    expect(fresh("old preview")).toEqual([]);
    expect(fresh("updated preview")).toHaveLength(1);
  });

  it("matches a root session by title, prompt, or id", () => {
    const tree: TaskTreeNode[] = [
      {
        task: createTask({
          id: "launch-root",
          title: "Launch prep",
          prompt: "Prepare the release notes and checklist",
        }),
        children: [],
      },
      {
        task: createTask({
          id: "billing-root",
          title: "Billing cleanup",
          prompt: "Fix Stripe invoice retry behavior",
        }),
        children: [],
      },
    ];

    expect(filterTaskTreeBySearch(tree, "Release notes.")).toEqual(
      filterTaskTreeBySearch(tree, "release notes"),
    );
    expect(filterTaskTreeBySearch(tree, "release notes").map((node) => node.task.id)).toEqual([
      "launch-root",
    ]);
    expect(filterTaskTreeBySearch(tree, "billing-root").map((node) => node.task.id)).toEqual([
      "billing-root",
    ]);
  });

  it("keeps the ancestor path when only a descendant matches", () => {
    const tree: TaskTreeNode[] = [
      {
        task: createTask({ id: "root", title: "Parent session" }),
        children: [
          {
            task: createTask({
              id: "child-match",
              title: "Investigate deploy failure",
              parentTaskId: "root",
            }),
            children: [],
          },
          {
            task: createTask({
              id: "child-drop",
              title: "Rename temp files",
              parentTaskId: "root",
            }),
            children: [],
          },
        ],
      },
    ];

    const result = filterTaskTreeBySearch(tree, "deploy failure");

    expect(result).toHaveLength(1);
    expect(result[0].task.id).toBe("root");
    expect(result[0].children.map((node) => node.task.id)).toEqual(["child-match"]);
  });
});

describe("shouldShowTaskInSidebarSessions", () => {
  it("hides remote-device shadow tasks from the sidebar", () => {
    expect(shouldShowTaskInSidebarSessions(createTask({ targetNodeId: "node-1" }))).toBe(false);
  });

  it("hides agent-panel test backing tasks from the sidebar", () => {
    expect(shouldShowTaskInSidebarSessions(createTask({ source: "managed_agent_panel" }))).toBe(
      false,
    );
  });

  it("keeps bot conversations in the Bots view instead of Sessions", () => {
    expect(
      shouldShowTaskInSidebarSessions(createTask({ agentConfig: { botConversation: true } })),
    ).toBe(false);
  });

  it("keeps local tasks visible in the sidebar", () => {
    expect(shouldShowTaskInSidebarSessions(createTask({}))).toBe(true);
  });

  it("lists a project run's tasks but not the run's own record", () => {
    expect(
      shouldShowTaskInSidebarSessions(
        createTask({ agentConfig: { workspaceProjectRun: { projectId: "p", runId: "r" } } }),
      ),
    ).toBe(false);
    expect(
      shouldShowTaskInSidebarSessions(
        createTask({
          agentConfig: { workspaceProjectTask: { projectId: "p", runId: "r", key: "brief" } },
        }),
      ),
    ).toBe(true);
  });
});

describe("isAutomatedSession", () => {
  it("treats scheduled and self-improvement tasks as automated", () => {
    expect(isAutomatedSession(createTask({ source: "cron" }))).toBe(true);
    expect(isAutomatedSession(createTask({ source: "improvement" }))).toBe(true);
    expect(isAutomatedSession(createTask({ source: "subconscious" }))).toBe(true);
  });

  it("keeps webhook and generic api tasks out of the automated bucket", () => {
    expect(isAutomatedSession(createTask({ source: "hook" }))).toBe(false);
    expect(isAutomatedSession(createTask({ source: "api" }))).toBe(false);
    expect(isAutomatedSession(createTask({ source: "managed_agent_panel" }))).toBe(false);
  });

  it("treats company and heartbeat api tasks as automated", () => {
    expect(isAutomatedSession(createTask({ source: "api", companyId: "company-123" }))).toBe(true);
    expect(isAutomatedSession(createTask({ source: "api", issueId: "issue-123" }))).toBe(true);
    expect(isAutomatedSession(createTask({ source: "api", heartbeatRunId: "run-123" }))).toBe(true);
  });

  it("keeps explicit manual tasks out of the automated bucket even when attached to a run", () => {
    expect(
      isAutomatedSession(
        createTask({
          source: "manual",
          heartbeatRunId: "run-123",
          issueId: "issue-123",
        }),
      ),
    ).toBe(false);
  });

  it("still treats legacy heartbeat tasks without an explicit manual source as automated", () => {
    expect(isAutomatedSession(createTask({ heartbeatRunId: "run-123" }))).toBe(true);
  });

  it("treats explicit Heartbeat titled tasks as automated even when linkage fields are missing", () => {
    expect(
      isAutomatedSession(createTask({ source: "api", title: "Heartbeat: CoWork OS Ops Lead" })),
    ).toBe(true);
    expect(
      isAutomatedSession(createTask({ title: "Heartbeat: cowork os inc Company Planner" })),
    ).toBe(true);
  });

  it("treats chief-of-staff autonomy task titles as automated", () => {
    expect(
      isAutomatedSession(createTask({ source: "hook", title: "Chief of Staff briefing" })),
    ).toBe(true);
    expect(
      isAutomatedSession(createTask({ source: "hook", title: "Routine prep: active pipeline" })),
    ).toBe(true);
    expect(
      isAutomatedSession(createTask({ source: "hook", title: "Follow up: launch checklist" })),
    ).toBe(true);
    expect(
      isAutomatedSession(
        createTask({ source: "hook", title: "Organize work session: onboarding redesign" }),
      ),
    ).toBe(true);
  });
});

describe("isActiveSessionStatus", () => {
  it("returns true for executing, planning, and interrupted", () => {
    expect(isActiveSessionStatus("executing")).toBe(true);
    expect(isActiveSessionStatus("planning")).toBe(true);
    expect(isActiveSessionStatus("interrupted")).toBe(true);
  });

  it("returns false for non-active statuses", () => {
    expect(isActiveSessionStatus("pending")).toBe(false);
    expect(isActiveSessionStatus("queued")).toBe(false);
    expect(isActiveSessionStatus("paused")).toBe(false);
    expect(isActiveSessionStatus("blocked")).toBe(false);
    expect(isActiveSessionStatus("completed")).toBe(false);
    expect(isActiveSessionStatus("failed")).toBe(false);
    expect(isActiveSessionStatus("cancelled")).toBe(false);
  });
});

describe("isAwaitingSessionStatus", () => {
  it("returns true for paused and blocked", () => {
    expect(isAwaitingSessionStatus("paused")).toBe(true);
    expect(isAwaitingSessionStatus("blocked")).toBe(true);
  });

  it("returns false for non-awaiting statuses", () => {
    expect(isAwaitingSessionStatus("pending")).toBe(false);
    expect(isAwaitingSessionStatus("queued")).toBe(false);
    expect(isAwaitingSessionStatus("planning")).toBe(false);
    expect(isAwaitingSessionStatus("executing")).toBe(false);
    expect(isAwaitingSessionStatus("interrupted")).toBe(false);
    expect(isAwaitingSessionStatus("completed")).toBe(false);
    expect(isAwaitingSessionStatus("failed")).toBe(false);
    expect(isAwaitingSessionStatus("cancelled")).toBe(false);
  });
});

describe("getSidebarRecencyBucket", () => {
  const now = new Date(2026, 9, 1, 15, 0, 0);
  const at = (daysAgo: number, hour = 9) => new Date(2026, 9, 1 - daysAgo, hour, 0, 0).getTime();

  it("buckets by the timestamp Recents sort by", () => {
    expect(getSidebarRecencyBucket({ createdAt: at(10), updatedAt: at(0) }, now)).toBe("Today");
    expect(getSidebarRecencyBucket({ createdAt: at(1), updatedAt: 0 }, now)).toBe("Yesterday");
    expect(getSidebarRecencyBucket({ createdAt: at(6), updatedAt: 0 }, now)).toBe(
      "Previous 7 days",
    );
    expect(getSidebarRecencyBucket({ createdAt: at(7), updatedAt: 0 }, now)).toBe("Earlier");
  });
});
