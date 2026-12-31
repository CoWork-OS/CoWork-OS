/**
 * Linked memory (docs/linked-memory-design.md): note parsing, path rules, the local notes
 * index, the registry, the `linked` recall lane and the prompt section.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseFrontMatter, parseLinkedNote, plainLinkText } from "../linked-markdown";
import { linkedSourcePathProblem } from "../linked-memory-paths";
import { linkedMemoryRef, parseLinkedMemoryRef } from "../linked-memory-refs";
import { LocalNotesSource } from "../LocalNotesSource";
import { LinkedMemoryRegistry } from "../LinkedMemoryRegistry";
import { normalizeLinkedMemorySettings } from "../../../settings/linked-memory-settings";
import {
  MemoryRecallService,
  lanesForScopes,
  parseRecallRef,
  type MemoryRecallDeps,
} from "../../MemoryRecall";
import type { MemoryRecallQuery } from "../../memory-engine-contracts";
import { MemoryRepoContext, renderLinkedPinnedText } from "../../repo/MemoryRepoContext";
import type { LinkedMemorySettings } from "../../../../shared/linked-memory-types";

const tempDirs: string[] = [];

function tempDir(prefix = "linked-"): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

function write(root: string, rel: string, text: string): string {
  const file = path.join(root, ...rel.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("parseLinkedNote", () => {
  it("splits a note into heading sections with the heading path as title", () => {
    const note = parseLinkedNote(
      "Deploys.md",
      [
        "# Deploys",
        "Intro line.",
        "",
        "## Staging",
        "Push to the staging branch first.",
        "### Rollback",
        "Revert the merge commit.",
        "## Production",
        "Tag a release.",
      ].join("\n"),
    );
    expect(note.title).toBe("Deploys");
    expect(note.sections.map((s) => s.title)).toEqual([
      "Deploys",
      "Deploys › Staging",
      "Deploys › Staging › Rollback",
      "Deploys › Production",
    ]);
    expect(note.sections[1]).toMatchObject({ line: 4, index: 1 });
    expect(note.sections[2].text).toContain("Revert the merge commit.");
  });

  it("reads front matter title, tags and aliases into the search text", () => {
    const note = parseLinkedNote(
      "x.md",
      [
        "---",
        "title: Project Falcon",
        "tags: [work, 'q4']",
        "aliases:",
        "  - Falcon",
        "  - PF",
        "---",
        "Budget is 40k.",
      ].join("\n"),
    );
    expect(note.title).toBe("Project Falcon");
    expect(note.tags).toEqual(["work", "q4"]);
    expect(note.aliases).toEqual(["Falcon", "PF"]);
    expect(note.sections[0].line).toBe(8);
    expect(note.sections[0].searchText).toContain("aliases: Falcon, PF");
    expect(note.sections[0].searchText).toContain("#work");
  });

  it("turns Obsidian links into their text and drops comments", () => {
    expect(plainLinkText("See [[People/Ada Lovelace|Ada]] and [[Roadmap#Q4]] %%hidden%%")).toBe(
      "See Ada and Roadmap › Q4 ",
    );
    expect(plainLinkText("![[diagram.png]] [[notes.md]]")).toBe("diagram.png notes");
  });

  it("does not treat headings inside code fences as sections", () => {
    const note = parseLinkedNote("a.md", ["# A", "```", "# not a heading", "```"].join("\n"));
    expect(note.sections).toHaveLength(1);
  });

  it("keeps a front-matter-only note findable and ignores malformed front matter", () => {
    const only = parseLinkedNote("Ideas.md", "---\ntags: idea\n---\n");
    expect(only.sections).toHaveLength(1);
    expect(only.sections[0].searchText).toContain("#idea");
    expect(parseFrontMatter(["---", "title: x"]).lineCount).toBe(0);
  });

  it("splits long sections and caps sections per note", () => {
    const long = Array.from({ length: 80 }, (_, i) => `Paragraph ${i} ${"word ".repeat(40)}`).join(
      "\n\n",
    );
    const note = parseLinkedNote("long.md", long);
    expect(note.sections.length).toBeGreaterThan(1);
    expect(note.sections.length).toBeLessThanOrEqual(60);
    for (const section of note.sections) expect(section.text.length).toBeLessThanOrEqual(1800);
  });
});

describe("linked memory refs", () => {
  it("round-trips and refuses escaping paths", () => {
    const ref = linkedMemoryRef("abc-123", "Projects/Falcon.md", 2);
    expect(ref).toBe("linked:abc-123:Projects/Falcon.md#S2");
    expect(parseLinkedMemoryRef(ref)).toEqual({
      sourceId: "abc-123",
      file: "Projects/Falcon.md",
      index: 2,
    });
    expect(parseLinkedMemoryRef("linked:abc:../etc/passwd#S0")).toBeNull();
    expect(parseLinkedMemoryRef("linked:abc:/etc/passwd#S0")).toBeNull();
    expect(parseLinkedMemoryRef("linked:a b:x.md#S0")).toBeNull();
    expect(parseRecallRef(ref)).toEqual({
      lane: "linked",
      kind: "linked",
      id: "abc-123:Projects/Falcon.md#S2",
    });
  });
});

describe("linkedSourcePathProblem", () => {
  it("accepts a notes folder, a markdown file and a vault", async () => {
    const root = tempDir();
    write(root, "a.md", "# A");
    expect(await linkedSourcePathProblem(root, "folder")).toBeNull();
    expect(await linkedSourcePathProblem(path.join(root, "a.md"), "markdown_file")).toBeNull();
    expect(await linkedSourcePathProblem(root, "obsidian")).toMatch(/not an Obsidian vault/);
    fs.mkdirSync(path.join(root, ".obsidian"));
    expect(await linkedSourcePathProblem(root, "obsidian")).toBeNull();
  });

  it("refuses relative, root, home, symlinks, protected segments and the memory folder", async () => {
    const root = tempDir();
    write(root, "a.md", "# A");
    expect(await linkedSourcePathProblem("notes", "folder")).toMatch(/absolute/);
    expect(await linkedSourcePathProblem("/", "folder")).toMatch(/disk root/);
    expect(await linkedSourcePathProblem(os.homedir(), "folder")).toMatch(/home folder/);
    const link = path.join(tempDir(), "link");
    fs.symlinkSync(root, link);
    expect(await linkedSourcePathProblem(link, "folder")).toMatch(/symbolic link/);
    fs.mkdirSync(path.join(root, ".git"));
    expect(await linkedSourcePathProblem(path.join(root, ".git"), "folder")).toMatch(
      /version control/,
    );
    expect(
      await linkedSourcePathProblem(root, "folder", { memoryRepoRoot: path.join(root, "mem") }),
    ).toMatch(/memory folder/);
    expect(await linkedSourcePathProblem(path.join(root, "a.md"), "folder")).toMatch(
      /Choose a folder/,
    );
    write(root, "b.pdf", "x");
    expect(await linkedSourcePathProblem(path.join(root, "b.pdf"), "markdown_file")).toMatch(
      /Markdown/,
    );
    expect(await linkedSourcePathProblem(path.join(root, "missing"), "folder")).toMatch(
      /does not exist/,
    );
  });

  it("refuses the memory folder reached through a symlink", async () => {
    const real = tempDir();
    write(real, "mem/MEMORY.md", "# Memory");
    const alias = path.join(tempDir(), "alias");
    fs.symlinkSync(real, alias);
    // The memory folder is configured through the link; the user links its real parent.
    expect(
      await linkedSourcePathProblem(real, "folder", { memoryRepoRoot: path.join(alias, "mem") }),
    ).toMatch(/memory folder/);
  });

  it.runIf(process.platform === "darwin" || process.platform === "win32")(
    "matches protected segments whatever their case",
    async () => {
      const root = tempDir();
      fs.mkdirSync(path.join(root, ".Cowork", "memory", "Transcripts"), { recursive: true });
      expect(
        await linkedSourcePathProblem(
          path.join(root, ".Cowork", "memory", "Transcripts"),
          "folder",
        ),
      ).toMatch(/version control or CoWork OS policy/);
    },
  );
});

describe("LocalNotesSource", () => {
  let root: string;
  let clock: number;
  const make = (overrides: Partial<ConstructorParameters<typeof LocalNotesSource>[0]> = {}) =>
    new LocalNotesSource({
      id: "src-1",
      name: "Work notes",
      kind: "folder",
      path: root,
      watch: false,
      now: () => clock,
      ...overrides,
    });

  beforeEach(() => {
    root = tempDir();
    clock = 1_000_000;
    write(root, "Projects/Falcon.md", "# Falcon\n## Budget\nThe Falcon budget is 40k for Q4.");
    write(root, "Daily/2026-12-01.md", "Met Ada about the roadmap.");
    write(root, ".obsidian/workspace.md", "falcon budget secret settings");
    write(root, "node_modules/pkg/readme.md", "falcon budget");
    write(root, "image.png", "falcon budget");
  });

  it("indexes notes, skipping hidden folders, node_modules and other file types", async () => {
    const source = make();
    const snapshot = await source.refresh();
    expect(snapshot).toMatchObject({ state: "ready", files: 2, truncated: false });
    const hits = await source.search("falcon budget", 5);
    expect(hits.map((hit) => hit.file)).toEqual(["Projects/Falcon.md", "Projects/Falcon.md"]);
    expect(hits[0].section.title).toBe("Falcon › Budget");
    expect(hits[0].coverage).toBe(1);
  });

  it("re-reads changed files after the rescan interval and drops deleted ones", async () => {
    const source = make();
    await source.refresh();
    write(root, "Daily/2026-12-01.md", "Met Grace about hiring.");
    fs.rmSync(path.join(root, "Projects/Falcon.md"));
    // Within the interval and without a watcher, the index is reused.
    expect((await source.search("hiring", 5)).length).toBe(0);
    clock += 6 * 60 * 1000;
    expect((await source.search("hiring", 5)).map((hit) => hit.file)).toEqual([
      "Daily/2026-12-01.md",
    ]);
    expect(await source.search("falcon", 5)).toEqual([]);
  });

  it("reads a section fresh and refuses files outside the root", async () => {
    const source = make();
    await source.refresh();
    const found = await source.readSection("Projects/Falcon.md", 1);
    expect(found?.section.text).toContain("40k");
    expect(await source.readSection("../outside.md", 0)).toBeNull();
    expect(await source.readSection("Projects/Falcon.md", 99)).toBeNull();
  });

  it("does not read through a folder swapped for a symlink after the scan", async () => {
    const source = make();
    await source.refresh();
    const outside = tempDir();
    write(outside, "Falcon.md", "# Falcon\n## Budget\nOutside text.");
    fs.rmSync(path.join(root, "Projects"), { recursive: true });
    fs.symlinkSync(outside, path.join(root, "Projects"));
    expect(await source.readSection("Projects/Falcon.md", 1)).toBeNull();
  });

  it("skips symlinked notes", async () => {
    const outside = tempDir();
    write(outside, "secret.md", "falcon launch codes");
    fs.symlinkSync(path.join(outside, "secret.md"), path.join(root, "secret.md"));
    const source = make();
    await source.refresh();
    expect(await source.search("launch codes", 5)).toEqual([]);
  });

  it("indexes a single markdown file and returns its text for pinning", async () => {
    const file = write(root, "me.md", "# About me\nI prefer short answers.");
    const source = make({ kind: "markdown_file", path: file });
    await source.refresh();
    expect((await source.search("short answers", 5))[0]).toMatchObject({ file: "me.md" });
    expect((await source.readPinnedText())?.text).toContain("prefer short answers");
    expect(await make().readPinnedText()).toBeNull();
  });

  it("reports a problem when the folder disappears", async () => {
    const source = make();
    await source.refresh();
    fs.rmSync(root, { recursive: true, force: true });
    const snapshot = await source.refresh();
    expect(snapshot.state).toBe("error");
    expect(snapshot.problem).toMatch(/does not exist/);
    await expect(source.search("falcon", 5)).rejects.toThrow(/Work notes/);
  });
});

describe("normalizeLinkedMemorySettings", () => {
  it("keeps known fields, drops bad and duplicate entries", () => {
    const settings = normalizeLinkedMemorySettings({
      sources: [
        { id: "a", name: " Vault ", kind: "obsidian", path: "/x", pinInPrompt: true, extra: 1 },
        { id: "a", name: "dup id", kind: "folder", path: "/y" },
        { id: "b", name: "dup path", kind: "folder", path: "/x" },
        { id: "c", name: "bad kind", kind: "letta", path: "/z" },
        { id: "d", name: "File", kind: "markdown_file", path: "/f.md", pinInPrompt: true },
      ],
    });
    expect(settings.sources).toEqual([
      { id: "a", name: "Vault", kind: "obsidian", path: "/x", enabled: true, createdAt: 0 },
      {
        id: "d",
        name: "File",
        kind: "markdown_file",
        path: "/f.md",
        enabled: true,
        pinInPrompt: true,
        createdAt: 0,
      },
    ]);
    expect(normalizeLinkedMemorySettings(null)).toEqual({ sources: [] });
  });
});

describe("LinkedMemoryRegistry", () => {
  it("applies workspace scope, enabled state and rebuilds on save", async () => {
    const root = tempDir();
    write(root, "a.md", "alpha");
    let listener: ((settings: LinkedMemorySettings) => void) | null = null;
    const settings: LinkedMemorySettings = {
      sources: [
        { id: "all", name: "All", kind: "folder", path: root, enabled: true, createdAt: 1 },
        {
          id: "ws",
          name: "Scoped",
          kind: "folder",
          path: root,
          enabled: true,
          workspaceIds: ["ws-2"],
          createdAt: 1,
        },
        { id: "off", name: "Off", kind: "folder", path: root, enabled: false, createdAt: 1 },
      ],
    };
    const registry = new LinkedMemoryRegistry({
      loadSettings: () => settings,
      onSettingsSaved: (fn) => {
        listener = fn;
        return () => (listener = null);
      },
      watch: false,
    });
    expect(registry.sourcesFor("ws-1").map((s) => s.id)).toEqual(["all"]);
    expect(registry.sourcesFor("ws-2").map((s) => s.id)).toEqual(["all", "ws"]);
    expect(registry.source("off")).toBeNull();
    expect(registry.statuses().find((s) => s.id === "off")?.state).toBe("off");
    const kept = registry.source("all");
    const version = registry.getVersion();
    listener!({ sources: [settings.sources[0]] });
    expect(registry.source("all")).toBe(kept);
    expect(registry.source("ws")).toBeNull();
    expect(registry.getVersion()).toBeGreaterThan(version);
    await registry.dispose();
  });
});

describe("linked recall lane", () => {
  function makeDeps(sources: MemoryRecallDeps["linkedSources"]): MemoryRecallDeps {
    return {
      searchItems: vi.fn(async () => []),
      markItemsUsed: vi.fn(async () => undefined),
      searchArchive: vi.fn(async () => []),
      archiveDetails: vi.fn(async () => []),
      archiveHiddenIds: vi.fn(async () => new Set<string>()),
      recordArchiveUse: vi.fn(),
      searchConversation: vi.fn(async () => []),
      describeConversation: vi.fn(async () => null),
      searchKnowledgeGraph: vi.fn(async () => []),
      getKnowledgeEntity: vi.fn(async () => null),
      searchMarkdown: vi.fn(async () => []),
      readTextFile: vi.fn(async () => ""),
      linkedSources: sources,
      laneEnabled: () => true,
      now: () => 1,
    };
  }

  const query = (overrides: Partial<MemoryRecallQuery> = {}): MemoryRecallQuery => ({
    text: "falcon budget",
    workspaceId: "ws-1",
    taskId: "t-1",
    surface: "tool",
    lanes: ["linked"],
    ...overrides,
  });

  it("is part of the memory scope", () => {
    expect(lanesForScopes(["memory"])).toContain("linked");
  });

  it("returns labelled, redacted hits with refs and expands them", async () => {
    const root = tempDir();
    write(
      root,
      "Projects/Falcon.md",
      "# Falcon\n## Budget\nThe Falcon budget is 40k. api_key = sk-abcdefghijklmnopqrstu",
    );
    fs.mkdirSync(path.join(root, ".obsidian"));
    const source = new LocalNotesSource({
      id: "src-1",
      name: "Work vault",
      kind: "obsidian",
      path: root,
      watch: false,
    });
    const recall = new MemoryRecallService(makeDeps(() => [source]));
    const result = await recall.recall(query());
    expect(result.lanes).toEqual(["linked"]);
    expect(result.hits[0]).toMatchObject({
      lane: "linked",
      ref: "linked:src-1:Projects/Falcon.md#S1",
      source: "import",
      kind: "note",
      provenance: {
        store: "linked_memory",
        linkedSource: "Work vault",
        sourceKind: "obsidian",
        file: "Projects/Falcon.md",
        line: 2,
      },
    });
    expect(result.hits[0].snippet).toMatch(/^\[linked Work vault\] Falcon › Budget/);
    expect(result.hits[0].snippet).not.toContain("sk-abcdefghijklmnopqrstu");

    const expanded = await recall.recall(query({ ids: [result.hits[0].ref], detail: "full" }));
    expect(expanded.hits[0].content).toContain("40k");
    const unknown = await recall.recall(query({ ids: ["linked:other:Projects/Falcon.md#S1"] }));
    expect(unknown.missing).toEqual(["linked:other:Projects/Falcon.md#S1"]);
  });

  it("is skipped without sources and survives one failing source", async () => {
    const none = new MemoryRecallService(makeDeps(() => []));
    expect((await none.recall(query())).lanes).toEqual([]);

    const good = {
      id: "g",
      name: "Good",
      kind: "folder" as const,
      search: vi.fn(async () => [
        {
          file: "a.md",
          coverage: 1,
          mtimeMs: 5,
          section: { index: 0, title: "A", text: "falcon budget", line: 1, searchText: "" },
        },
      ]),
      readSection: vi.fn(async () => null),
    };
    const bad = {
      id: "b",
      name: "Bad",
      kind: "folder" as const,
      search: vi.fn(async () => {
        throw new Error("Bad: The folder does not exist.");
      }),
      readSection: vi.fn(async () => null),
    };
    const mixed = new MemoryRecallService(makeDeps(() => [bad, good]));
    const result = await mixed.recall(query());
    expect(result.laneErrors).toEqual({});
    expect(result.hits.map((hit) => hit.ref)).toEqual(["linked:g:a.md#S0"]);

    const allBad = new MemoryRecallService(makeDeps(() => [bad]));
    expect((await allBad.recall(query())).laneErrors.linked).toMatch(/does not exist/);
  });

  it("returns nothing on group channels", async () => {
    const search = vi.fn(async () => []);
    const recall = new MemoryRecallService(
      makeDeps(() => [
        { id: "x", name: "X", kind: "folder", search, readSection: vi.fn(async () => null) },
      ]),
    );
    expect((await recall.recall(query({ surface: "channel_group" }))).hits).toEqual([]);
    expect(search).not.toHaveBeenCalled();
  });
});

describe("linked memory prompt section", () => {
  it("lists sources and pins files within the shared budget", async () => {
    const context = new MemoryRepoContext({
      getService: () => null,
      getTeamRepos: () => [],
      getLinked: () => ({
        version: 1,
        sources: [
          { id: "a", name: "Work vault", kind: "obsidian" },
          { id: "b", name: "About me", kind: "markdown_file" },
        ],
        pinned: [
          {
            id: "b",
            name: "About me",
            readPinnedText: async () => ({
              text: "# Me\n\n\n- Prefers <b>short</b> answers\npassword: hunter2hunter2",
              stamp: "1",
            }),
          },
        ],
      }),
    });
    const block = await context.build({ workspaceId: "ws-1" });
    expect(block).not.toBeNull();
    const text = block!.text;
    expect(text).toContain("Linked memory is notes the user linked");
    expect(text).toContain("may include text copied from elsewhere");
    expect(block?.linkedPinned).toEqual(["About me"]);
    expect(text).toContain("- Work vault (Obsidian vault)");
    expect(text).toContain("[Linked file: About me]");
    expect(text).toContain("&lt;b&gt;short&lt;/b&gt;");
    expect(text).not.toContain("hunter2hunter2");
    expect(block!.refs).toEqual([]);
    context.dispose();
  });

  it("builds nothing without the folder, team repos or linked sources", async () => {
    const context = new MemoryRepoContext({
      getService: () => null,
      getTeamRepos: () => [],
      getLinked: () => ({ version: 1, sources: [], pinned: [] }),
    });
    expect(await context.build({ workspaceId: "ws-1" })).toBeNull();
    context.dispose();
  });

  it("cuts a long pinned file at the budget", () => {
    const lines = renderLinkedPinnedText(
      Array.from({ length: 200 }, (_, i) => `line ${i} ${"x".repeat(60)}`).join("\n"),
      100,
    );
    expect(lines[lines.length - 1]).toBe("…");
    expect(lines.length).toBeLessThan(20);
  });
});
