import { describe, expect, it } from "vitest";
import type { Task, UnifiedRecallResult } from "../../../../shared/types";
import { translate } from "../../../i18n/catalog";
import {
  buildActionItems,
  buildCommandMenuSections,
  buildFileItems,
  buildMessageItems,
  buildSessionItems,
  buildSettingItems,
  buildSettingsIndex,
  buildShortcutItems,
  commandMenuMatchScore,
  flattenCommandMenuSections,
  isCommandMenuShortcut,
  moveCommandMenuSelection,
  normalizeCommandMenuQuery,
  type CommandMenuActionSpec,
  type CommandMenuSettingsEntry,
  type CommandMenuShortcutSpec,
} from "../command-menu-model";

const actions: CommandMenuActionSpec[] = [
  {
    id: "new",
    title: "New session",
    keywords: ["create"],
    shortcut: "⌘N",
    action: { type: "new-session" },
  },
  { id: "settings", title: "Open Settings", action: { type: "open-settings" } },
  { id: "go-inbox", title: "Go to Inbox", action: { type: "navigate", destination: "inbox" } },
];

function task(id: string, title: string, extra: Partial<Task> = {}): Task {
  return { id, title, prompt: "", updatedAt: 0, ...extra } as Task;
}

const settings: CommandMenuSettingsEntry[] = [
  { tab: "appearance", label: "Appearance", group: "General", terms: ["theme", "dark mode"] },
  { tab: "voice", label: "Voice Mode", group: "General", terms: ["microphone", "speech"] },
  { tab: "mcp", label: "MCP Servers", group: "Skills & Tools", terms: ["connectors"] },
];

function hit(taskId: string | undefined, rank: number, snippet: string): UnifiedRecallResult {
  return {
    sourceType: "message",
    objectId: `${taskId}:e-${rank}`,
    workspaceId: "workspace-1",
    timestamp: rank,
    rank,
    snippet,
    taskId,
    title: `Title ${taskId}`,
    metadata: {
      eventType: "user_message",
      role: "user",
      eventId: `e-${rank}`,
      conversationId: `c-${rank}`,
      sessionTitle: `Title ${taskId}`,
    },
  };
}

describe("query matching", () => {
  it("normalizes case and whitespace", () => {
    expect(normalizeCommandMenuQuery("  Open   SETTINGS ")).toBe("open settings");
  });

  it("needs every token and ranks title matches above other text", () => {
    expect(commandMenuMatchScore("Open Settings", "", "open set")).toBe(4);
    expect(commandMenuMatchScore("Open Settings", "", "settings")).toBe(3);
    expect(commandMenuMatchScore("Open Settings", "", "tting")).toBe(2);
    expect(commandMenuMatchScore("Open Settings", "preferences", "pref")).toBe(1);
    expect(commandMenuMatchScore("Open Settings", "preferences", "open missing")).toBe(0);
    expect(commandMenuMatchScore("Anything", "", "")).toBe(1);
  });
});

describe("actions", () => {
  it.each(["nueva sesión", "nueva sesion", "nueva tarea", "new session"])(
    "finds the Spanish session command for %s without changing its action",
    (query) => {
      const [item] = buildActionItems(
        [
          {
            ...actions[0],
            title: translate("es-ES", "sessionEntry.newSession"),
            keywords: translate("es-ES", "sessionEntry.searchKeywords"),
          },
        ],
        query,
        1,
      );
      expect(item).toMatchObject({
        title: "Nueva sesión",
        shortcut: "⌘N",
        action: { type: "new-session" },
      });
    },
  );

  it("finds an action by title or keyword and keeps its shortcut", () => {
    expect(buildActionItems(actions, "create", 5)).toEqual([
      {
        kind: "action",
        id: "action:new",
        title: "New session",
        shortcut: "⌘N",
        action: { type: "new-session" },
      },
    ]);
    expect(buildActionItems(actions, "inbox", 5).map((item) => item.title)).toEqual([
      "Go to Inbox",
    ]);
  });

  it("lists actions in their given order with no query, up to the limit", () => {
    expect(buildActionItems(actions, "", 2).map((item) => item.title)).toEqual([
      "New session",
      "Open Settings",
    ]);
  });
});

describe("sessions", () => {
  const tasks = [
    task("t1", "Quarterly report", { updatedAt: 10, sidebarPromptPreview: "Draft the Q3 numbers" }),
    task("t2", "Fix login bug", { updatedAt: 30, resultSummary: "Patched the report exporter" }),
    task("t3", "Report on churn", { updatedAt: 20 }),
  ];

  it("shows the most recently updated sessions with no query", () => {
    expect(buildSessionItems(tasks, "", 2).map((item) => item.id)).toEqual([
      "session:t2",
      "session:t3",
    ]);
  });

  it("limits recent sessions before reading previews and skips temporary sessions", () => {
    const older = task("older", "Old", { updatedAt: 1 });
    Object.defineProperty(older, "sidebarPromptPreview", {
      get: () => {
        throw new Error("read preview outside the visible page");
      },
    });
    const recent = task("recent", "Recent", { updatedAt: 2, sidebarPromptPreview: "Visible" });
    const temporary = task("temp", "Temporary", { updatedAt: 3, agentConfig: { temporary: true } });
    expect(buildSessionItems([older, recent, temporary], "  ", 1)).toMatchObject([
      { id: "session:recent", subtitle: "Visible" },
    ]);
  });

  it("ranks a title match above a match in the summary, newest first within a rank", () => {
    expect(buildSessionItems(tasks, "report", 5).map((item) => item.id)).toEqual([
      "session:t3",
      "session:t1",
      "session:t2",
    ]);
  });

  it("finds a session by its prompt preview or its id and shows the preview", () => {
    const [byPrompt] = buildSessionItems(tasks, "q3 numbers", 5);
    expect(byPrompt).toMatchObject({
      kind: "session",
      taskId: "t1",
      subtitle: "Draft the Q3 numbers",
    });
    expect(buildSessionItems(tasks, "t2", 5).map((item) => item.id)).toEqual(["session:t2"]);
  });

  it("names an untitled session and omits a subtitle that repeats the title", () => {
    const [item] = buildSessionItems([task("t9", "  ", { prompt: "" })], "", 5);
    expect(item).toMatchObject({ title: "Untitled session" });
    const [same] = buildSessionItems([task("t8", "Hello", { prompt: "hello" })], "", 5);
    expect(same.subtitle).toBeUndefined();
  });
});

describe("settings", () => {
  it("builds the index from sidebar items and their search terms", () => {
    const index = buildSettingsIndex(
      [
        { tab: "voice", label: "Voice Mode", group: "General" },
        { tab: "tray", label: "Menu Bar", group: "General", macOnly: true },
      ],
      { voice: [{ terms: ["microphone"] }, { terms: ["speech"] }] },
      false,
    );
    expect(index).toEqual([
      { tab: "voice", label: "Voice Mode", group: "General", terms: ["microphone", "speech"] },
    ]);
  });

  it("finds a section by label, group or search term", () => {
    expect(buildSettingItems(settings, "voice", 5)[0]).toMatchObject({
      kind: "setting",
      tab: "voice",
      subtitle: "General",
    });
    expect(buildSettingItems(settings, "dark mode", 5).map((item) => item.id)).toEqual([
      "setting:appearance",
    ]);
    expect(buildSettingItems(settings, "tools", 5).map((item) => item.id)).toEqual(["setting:mcp"]);
  });

  it("localizes labels and groups for es-ES while keeping the English terms searchable", () => {
    const index = buildSettingsIndex(
      [
        { tab: "voice", label: "Voice Mode", group: "General" },
        { tab: "skills", label: "Skills", group: "Skills & Tools" },
        { tab: "tray", label: "Menu Bar", group: "General", macOnly: true },
      ],
      { voice: [{ terms: ["microphone"] }] },
      false,
      "es-ES",
    );
    expect(index).toEqual([
      {
        tab: "voice",
        label: "Modo de voz",
        group: "General",
        terms: ["Voice Mode", "microphone"],
      },
      {
        tab: "skills",
        label: "Skills",
        group: "Skills y herramientas",
        terms: ["Skills & Tools"],
      },
    ]);
    // Bilingual search: the Spanish label, the English original and the search terms all match.
    expect(buildSettingItems(index, "Modo de voz", 5).map((item) => item.id)).toEqual([
      "setting:voice",
    ]);
    expect(buildSettingItems(index, "Voice Mode", 5).map((item) => item.id)).toEqual([
      "setting:voice",
    ]);
    expect(buildSettingItems(index, "microphone", 5).map((item) => item.id)).toEqual([
      "setting:voice",
    ]);
    expect(buildSettingItems(index, "Skills y herramientas", 5).map((item) => item.id)).toEqual([
      "setting:skills",
    ]);
    expect(buildSettingItems(index, "Skills & Tools", 5).map((item) => item.id)).toEqual([
      "setting:skills",
    ]);
  });

  it("keeps literal labels for tabs and groups without a catalog key", () => {
    const index = buildSettingsIndex(
      [{ tab: "unknown-tab", label: "Unknown Tab", group: "Unknown Group" }],
      {},
      false,
      "es-ES",
    );
    expect(index).toEqual([
      {
        tab: "unknown-tab",
        label: "Unknown Tab",
        group: "Unknown Group",
        terms: [],
      },
    ]);
  });
});

describe("messages", () => {
  it("exposes each occurrence of identical text in an expanded session using distinct event ids", () => {
    const results = [
      hit("a", 3, "the_same text"),
      hit("b", 2, "other text"),
      hit("a", 1, "the_same text"),
      hit(undefined, 4, "orphan"),
    ];
    const items = buildMessageItems(results, 5);
    expect(items.map((item) => item.id)).toEqual([
      "message-group:a",
      "message:a:c-3",
      "message:a:c-1",
      "message:b:c-2",
    ]);
    expect(items[0]).toMatchObject({
      kind: "message-group",
      expanded: true,
      count: 2,
      title: "Title a",
    });
    expect(items[1]).toMatchObject({
      eventId: "e-3",
      taskId: "a",
      subtitle: "the_same text",
      title: "You",
    });
    expect(items[2]).toMatchObject({ eventId: "e-1", taskId: "a", subtitle: "the_same text" });
    expect(
      buildMessageItems(results, 5, new Map(), new Map([["a", false]])).map((item) => item.id),
    ).toEqual(["message-group:a", "message:b:c-2"]);
  });

  it("keeps a legacy index hit without inventing a transcript identity", () => {
    const result = hit("a", 1, "old text");
    result.metadata = { conversationId: "dcl_1" };
    expect(buildMessageItems([result], 5)[0]).toMatchObject({
      kind: "message",
      taskId: "a",
      eventId: undefined,
    });
  });

  it("uses the current session title, then the indexed session title for unloaded sessions", () => {
    const results = [hit("a", 1, "found here"), hit("b", 2, "and here")];
    const items = buildMessageItems(results, 5, new Map([["a", "Budget review"]]));
    expect(items.map((item) => item.title)).toEqual(["Title b", "Budget review"]);
  });

  it("deduplicates representations of one event and ignores activity feed entries", () => {
    const result = hit("b", 1, "real text");
    const activity = { ...result, metadata: { activityType: "model_routing" } };
    expect(buildMessageItems([activity, result, result], 5).map((item) => item.id)).toEqual([
      "message:b:c-1",
    ]);
  });
});

describe("sections", () => {
  const sources = {
    actions,
    tasks: [task("t1", "Voice memo notes", { updatedAt: 5 })],
    settings,
    messages: [hit("m1", 1, "talked about voice")],
  };

  it("shows actions and recent sessions before anything is typed", () => {
    const sections = buildCommandMenuSections({ ...sources, scope: "all", query: "" });
    expect(sections.map((section) => [section.id, section.label])).toEqual([
      ["actions", "Actions"],
      ["sessions", "Recent sessions"],
    ]);
  });

  it("adds settings and messages once there is a query, and drops empty sections", () => {
    const sections = buildCommandMenuSections({ ...sources, scope: "all", query: "voice" });
    expect(sections.map((section) => section.id)).toEqual(["settings", "sessions", "messages"]);
    expect(flattenCommandMenuSections(sections).map((item) => item.id)).toEqual([
      "setting:voice",
      "session:t1",
      "message:m1:c-1",
    ]);
  });

  it("limits a scope to its own section and lists every setting there without a query", () => {
    const only = buildCommandMenuSections({ ...sources, scope: "settings", query: "" });
    expect(only.map((section) => section.id)).toEqual(["settings"]);
    expect(only[0].items).toHaveLength(3);
    expect(buildCommandMenuSections({ ...sources, scope: "messages", query: "" })).toEqual([]);
  });

  it("caps each section in the combined view", () => {
    const many = Array.from({ length: 20 }, (_, index) =>
      task(`s${index}`, `Session ${index}`, { updatedAt: index }),
    );
    const sections = buildCommandMenuSections({
      ...sources,
      tasks: many,
      scope: "all",
      query: "session",
    });
    expect(sections.find((section) => section.id === "sessions")?.items).toHaveLength(6);
    const single = buildCommandMenuSections({
      ...sources,
      tasks: many,
      scope: "sessions",
      query: "session",
    });
    expect(single[0].items).toHaveLength(20);
  });
});

describe("keyboard", () => {
  it("wraps the selection at both ends", () => {
    expect(moveCommandMenuSelection(0, -1, 3)).toBe(2);
    expect(moveCommandMenuSelection(2, 1, 3)).toBe(0);
    expect(moveCommandMenuSelection(1, 1, 3)).toBe(2);
    expect(moveCommandMenuSelection(0, 1, 0)).toBe(0);
  });

  it("recognises Cmd+K and Ctrl+K only without other modifiers", () => {
    const base = { key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isCommandMenuShortcut({ ...base, metaKey: true })).toBe(true);
    expect(isCommandMenuShortcut({ ...base, key: "K", ctrlKey: true })).toBe(true);
    expect(isCommandMenuShortcut(base)).toBe(false);
    expect(isCommandMenuShortcut({ ...base, metaKey: true, shiftKey: true })).toBe(false);
    expect(isCommandMenuShortcut({ ...base, metaKey: true, altKey: true })).toBe(false);
    expect(isCommandMenuShortcut({ ...base, key: "j", metaKey: true })).toBe(false);
  });
});

describe("shortcuts", () => {
  const shortcuts: CommandMenuShortcutSpec[] = [
    { id: "menu", title: "Open the command menu", keys: "⌘K", where: "Anywhere" },
    {
      id: "next",
      title: "Next session that needs you",
      keys: "⌘⇧U",
      where: "Anywhere",
      keywords: ["unread"],
      action: { type: "next-attention-session" },
    },
    { id: "tab", title: "New tab", keys: "⌘T", where: "Browser" },
  ];

  it("finds a shortcut by title, keyword, place or keys, and keeps its action", () => {
    expect(buildShortcutItems(shortcuts, "unread", 10)).toEqual([
      {
        kind: "shortcut",
        id: "shortcut:next",
        title: "Next session that needs you",
        subtitle: "Anywhere",
        shortcut: "⌘⇧U",
        action: { type: "next-attention-session" },
      },
    ]);
    expect(buildShortcutItems(shortcuts, "browser", 10).map((item) => item.id)).toEqual([
      "shortcut:tab",
    ]);
    expect(buildShortcutItems(shortcuts, "⌘t", 10).map((item) => item.id)).toEqual([
      "shortcut:tab",
    ]);
    expect(buildShortcutItems(shortcuts, "menu", 10)[0]).not.toHaveProperty("action");
  });

  it("lists every shortcut in the Shortcuts scope, and a few in All once something is typed", () => {
    const base = { actions: [], tasks: [], settings: [], messages: [], shortcuts };
    const scoped = buildCommandMenuSections({ ...base, scope: "shortcuts", query: "" });
    expect(scoped.map((section) => section.id)).toEqual(["shortcuts"]);
    expect(scoped[0].items).toHaveLength(3);
    expect(buildCommandMenuSections({ ...base, scope: "all", query: "" })).toEqual([]);
    expect(
      buildCommandMenuSections({ ...base, scope: "all", query: "tab" }).map((s) => s.id),
    ).toEqual(["shortcuts"]);
  });
});

describe("files", () => {
  const files = {
    root: "/work",
    partial: false,
    hits: [
      { path: "/work/plan.md", relativePath: "plan.md", name: "plan.md" },
      { path: "/work/docs/q4/plan-b.md", relativePath: "docs/q4/plan-b.md", name: "plan-b.md" },
    ],
  };

  it("titles a row with the file name, its folder below, and keeps the root to open it", () => {
    expect(buildFileItems(files, 10)).toEqual([
      {
        kind: "file",
        id: "file:plan.md",
        title: "plan.md",
        subtitle: undefined,
        path: "/work/plan.md",
        root: "/work",
      },
      {
        kind: "file",
        id: "file:docs/q4/plan-b.md",
        title: "plan-b.md",
        subtitle: "docs/q4",
        path: "/work/docs/q4/plan-b.md",
        root: "/work",
      },
    ]);
    expect(buildFileItems(files, 1)).toHaveLength(1);
    expect(buildFileItems(null, 10)).toEqual([]);
  });

  it("shows files after sessions once there is a query, in all and in their own scope", () => {
    const base = { actions: [], tasks: [], settings: [], messages: [], files };
    expect(buildCommandMenuSections({ ...base, scope: "all", query: "" })).toEqual([]);
    expect(buildCommandMenuSections({ ...base, scope: "files", query: "" })).toEqual([]);
    const all = buildCommandMenuSections({
      ...base,
      tasks: [task("t1", "plan review")],
      scope: "all",
      query: "plan",
    });
    expect(all.map((section) => section.id)).toEqual(["sessions", "files"]);
    const only = buildCommandMenuSections({ ...base, scope: "files", query: "plan" });
    expect(only.map((section) => [section.id, section.label])).toEqual([["files", "Files"]]);
    expect(only[0].items).toHaveLength(2);
  });
});
