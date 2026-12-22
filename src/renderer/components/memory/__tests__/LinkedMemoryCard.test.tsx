import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  LINKED_MEMORY_MAX_SOURCES,
  type LinkedMemorySourceStatus,
} from "../../../../shared/linked-memory-types";
import { UnsupportedBrowserHostMethodError } from "../../../host/browser-host-bridge";
import {
  addLinkedSource,
  anyLinkedSourceIndexing,
  isUnsupportedHostError,
  linkedSourceStatusLine,
  linkedSourceSyncNote,
  linkedSourceTruncatedNote,
  removeLinkedSource,
  testSearchLinkedSource,
  updateLinkedSource,
  upsertLinkedSource,
  type LinkedMemoryApi,
} from "../linked-memory-model";
import {
  LinkedMemoryCard,
  LinkedMemoryView,
  type LinkedMemoryViewProps,
} from "../LinkedMemoryCard";

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0);

function source(overrides: Partial<LinkedMemorySourceStatus> = {}): LinkedMemorySourceStatus {
  return {
    id: "src-1",
    name: "Work vault",
    kind: "obsidian",
    path: "/Users/sam/Vault",
    enabled: true,
    createdAt: NOW - 86_400_000,
    state: "ready",
    files: 1204,
    sections: 5000,
    truncated: false,
    lastIndexedAt: NOW - 3 * 60_000,
    ...overrides,
  };
}

function api(overrides: Partial<LinkedMemoryApi> = {}): LinkedMemoryApi {
  return {
    listLinkedMemorySources: vi.fn(async () => ({ sources: [], memoryFolderReady: true })),
    addLinkedMemorySource: vi.fn(async () => ({ cancelled: true as const })),
    updateLinkedMemorySource: vi.fn(async (request) => ({ source: source(request) })),
    removeLinkedMemorySource: vi.fn(async () => ({ success: true as const })),
    ...overrides,
  };
}

function view(overrides: Partial<LinkedMemoryViewProps> = {}): string {
  const props: LinkedMemoryViewProps = {
    sources: [],
    memoryFolderReady: true,
    loaded: true,
    unsupported: false,
    loadError: null,
    busy: null,
    feedback: null,
    onAdd: vi.fn(),
    onToggle: vi.fn(),
    onPinInPrompt: vi.fn(),
    onRename: vi.fn(),
    onRefresh: vi.fn(),
    onOpen: vi.fn(),
    onRemove: vi.fn(),
    onTestSearch: vi.fn(),
    ...overrides,
  };
  return renderToStaticMarkup(<LinkedMemoryView {...props} />);
}

describe("Linked memory status", () => {
  it("describes each state of a source", () => {
    expect(linkedSourceStatusLine(source(), NOW)).toEqual({
      tone: "success",
      text: "1,204 notes · indexed 3m ago",
    });
    expect(linkedSourceStatusLine(source({ kind: "markdown_file", sections: 1 }), NOW).text).toBe(
      "1 section · indexed 3m ago",
    );
    expect(linkedSourceStatusLine(source({ state: "indexing" }), NOW).text).toBe("Indexing…");
    expect(
      linkedSourceStatusLine(source({ state: "error", problem: "The folder is missing." }), NOW),
    ).toEqual({ tone: "warning", text: "The folder is missing." });
    expect(linkedSourceStatusLine(source({ enabled: false }), NOW).text).toBe("Off");
    expect(linkedSourceStatusLine(source({ state: "off" }), NOW).text).toBe("Off");
  });

  it("notes a folder with more notes than are searched", () => {
    expect(linkedSourceTruncatedNote(source())).toBeNull();
    expect(linkedSourceTruncatedNote(source({ truncated: true }))).toBe(
      "Only the first 5,000 notes are searched.",
    );
  });

  it("polls only while an enabled source is indexing", () => {
    expect(anyLinkedSourceIndexing([source()])).toBe(false);
    expect(anyLinkedSourceIndexing([source(), source({ id: "b", state: "indexing" })])).toBe(true);
    expect(anyLinkedSourceIndexing([source({ state: "indexing", enabled: false })])).toBe(false);
  });

  it("replaces a source by id or appends a new one", () => {
    const list = [source(), source({ id: "b", name: "Notes" })];
    expect(
      upsertLinkedSource(list, source({ id: "b", name: "Renamed" })).map((s) => s.name),
    ).toEqual(["Work vault", "Renamed"]);
    expect(upsertLinkedSource(list, source({ id: "c" }))).toHaveLength(3);
  });
});

describe("Linked memory view", () => {
  it("renders each source with its kind, status and controls", () => {
    const html = view({
      sources: [
        source(),
        source({ id: "src-2", name: "Inbox", state: "indexing" }),
        source({
          id: "src-3",
          name: "Old notes",
          kind: "folder",
          state: "error",
          problem: "The folder is missing.",
        }),
        source({ id: "src-4", name: "Big folder", kind: "folder", truncated: true }),
        source({ id: "src-5", name: "Paused", enabled: false, state: "off" }),
        source({
          id: "src-6",
          name: "About me",
          kind: "markdown_file",
          sections: 12,
          pinInPrompt: true,
        }),
      ],
    });
    expect(html).not.toContain("Linked memory needs");
    expect(html).toContain("CoWork never");
    expect(html).toContain("Work vault");
    expect(html).toContain("Obsidian vault");
    expect(html).toContain("1,204 notes · indexed");
    expect(html).toContain("Indexing…");
    expect(html).toContain("The folder is missing.");
    expect(html).toContain("Only the first 5,000 notes are searched.");
    expect(html).toContain("Folder of notes");
    expect(html).toMatch(/aria-label="Search Work vault"[^>]*checked/);
    expect(html).not.toMatch(/aria-label="Search Paused"[^>]*checked/);
    // "Show in prompts" only for a Markdown file.
    expect(html.match(/Show in prompts/g)).toHaveLength(1);
    const pinned = html.slice(html.indexOf('data-testid="linked-memory-source-src-6"'));
    expect(pinned).toMatch(/type="checkbox"[^>]*checked/);
    for (const label of ["Refresh", "Open", "Rename", "Remove", "Test search"]) {
      expect(html).toContain(`>${label}</button>`);
    }
    expect(html).not.toContain("memory folder is on");
  });

  it("says linked memory waits for the memory folder", () => {
    expect(view({ memoryFolderReady: false })).toContain(
      "Linked memory is searched while the memory folder is on.",
    );
  });

  it("offers the four kinds and disables Add at the limit", () => {
    const html = view();
    expect(html).toContain(">Markdown file</option>");
    expect(html).toContain(">Folder of notes</option>");
    expect(html).toContain(">Obsidian vault</option>");
    expect(html).toContain(">Git repository</option>");
    expect(html).not.toContain("linked-memory-git-form");
    expect(html).not.toMatch(/disabled=""[^>]*>Add…/);
    const full = view({
      sources: Array.from({ length: LINKED_MEMORY_MAX_SOURCES }, (_, i) => source({ id: `s${i}` })),
    });
    expect(full).toMatch(/disabled=""[^>]*>Add…/);
    expect(full).toContain(`up to ${LINKED_MEMORY_MAX_SOURCES} sources`);
  });

  it("shows an add error", () => {
    const html = view({ feedback: { tone: "error", text: "That location is already linked." } });
    expect(html).toMatch(/role="alert"[^>]*>That location is already linked\./);
  });

  it("says when the host has no linked memory", () => {
    const html = view({ unsupported: true });
    expect(html).toContain("Linked memory needs the desktop app.");
    expect(html).not.toContain("Add…");
  });
});

describe("Linked memory card", () => {
  it("renders the unsupported notice without calling the host", () => {
    const host = api();
    const html = renderToStaticMarkup(<LinkedMemoryCard available={false} api={() => host} />);
    expect(html).toContain("Linked memory needs the desktop app.");
    expect(host.listLinkedMemorySources).not.toHaveBeenCalled();
  });

  it("recognises the browser host's unsupported error", () => {
    expect(
      isUnsupportedHostError(new UnsupportedBrowserHostMethodError("listLinkedMemorySources")),
    ).toBe(true);
    expect(isUnsupportedHostError(new Error("boom"))).toBe(false);
    expect(isUnsupportedHostError(null)).toBe(false);
  });
});

describe("Linked memory actions", () => {
  it("ignores a cancelled picker", async () => {
    const host = api();
    expect(await addLinkedSource(host, "folder")).toEqual({ feedback: null });
    expect(host.addLinkedMemorySource).toHaveBeenCalledWith({ kind: "folder" });
  });

  it("shows main's add error", async () => {
    const host = api({
      addLinkedMemorySource: vi.fn(async () => ({ error: "You can link up to 10 sources." })),
    });
    expect(await addLinkedSource(host, "obsidian")).toEqual({
      feedback: { tone: "error", text: "You can link up to 10 sources." },
    });
  });

  it("strips Electron's prefix from a thrown error", async () => {
    const host = api({
      addLinkedMemorySource: vi.fn(async () => {
        throw new Error(
          "Error invoking remote method 'linkedMemory:add': Error: Rate limit exceeded.",
        );
      }),
    });
    expect((await addLinkedSource(host, "markdown_file")).feedback).toEqual({
      tone: "error",
      text: "Rate limit exceeded.",
    });
  });

  it("adds the linked source", async () => {
    const added = source({ id: "new", name: "Journal" });
    const host = api({ addLinkedMemorySource: vi.fn(async () => ({ source: added })) });
    expect(await addLinkedSource(host, "folder")).toEqual({
      source: added,
      feedback: { tone: "success", text: 'Linked "Journal".' },
    });
  });

  it("sends only the changed field when toggling", async () => {
    const host = api();
    const outcome = await updateLinkedSource(host, { id: "src-1", enabled: false });
    expect(host.updateLinkedMemorySource).toHaveBeenCalledWith({ id: "src-1", enabled: false });
    expect(outcome.source?.enabled).toBe(false);
    expect(outcome.feedback).toBeNull();

    await updateLinkedSource(host, { id: "src-1", pinInPrompt: true });
    expect(host.updateLinkedMemorySource).toHaveBeenLastCalledWith({
      id: "src-1",
      pinInPrompt: true,
    });
  });

  it("says the files stay when a source is removed", async () => {
    const host = api();
    const outcome = await removeLinkedSource(host, { id: "src-1", name: "Work vault" });
    expect(host.removeLinkedMemorySource).toHaveBeenCalledWith({ id: "src-1" });
    expect(outcome.removedId).toBe("src-1");
    expect(outcome.feedback?.text).toContain("files were not changed");
  });

  it("keeps at most five test search hits", async () => {
    const hits = Array.from({ length: 8 }, (_, i) => ({
      file: `n${i}.md`,
      title: `N${i}`,
      snippet: "x",
    }));
    const host = api({ testSearchLinkedMemorySource: vi.fn(async () => ({ hits })) });
    const result = await testSearchLinkedSource(host, "src-1", "  roadmap ");
    expect(host.testSearchLinkedMemorySource).toHaveBeenCalledWith({
      id: "src-1",
      query: "roadmap",
    });
    expect(result.status === "done" && result.hits).toHaveLength(5);
    expect(await testSearchLinkedSource(api(), "src-1", "roadmap")).toEqual({
      status: "error",
      text: "Test search needs the desktop app.",
    });
  });
});

describe("Linked Git repositories", () => {
  const git = (overrides: Partial<LinkedMemorySourceStatus> = {}) =>
    source({
      id: "git-1",
      name: "Team notes",
      kind: "git",
      path: "",
      remoteUrl: "https://github.com/team/notes.git",
      branch: "main",
      files: 42,
      lastPulledAt: NOW - 5 * 60_000,
      ...overrides,
    });

  it("shows a URL and branch form instead of the picker for Git", () => {
    const html = view({ initialAddKind: "git" });
    expect(html).toContain('data-testid="linked-memory-git-form"');
    expect(html).toContain('aria-label="Repository URL"');
    expect(html).toContain('aria-label="Branch (optional)"');
    expect(html).toMatch(/disabled=""[^>]*>Clone and link/);
    expect(html).not.toContain(">Add…</button>");
    expect(html).toContain("stores no credentials");
  });

  it("describes clone, pull and pull failure states, without Open", () => {
    expect(linkedSourceStatusLine(git(), NOW)).toEqual({
      tone: "success",
      text: "42 notes · pulled 5m ago",
    });
    expect(linkedSourceStatusLine(git({ state: "cloning" }), NOW).text).toBe(
      "Cloning the repository…",
    );
    expect(anyLinkedSourceIndexing([git({ state: "cloning" })])).toBe(true);
    expect(linkedSourceSyncNote(git({ syncError: "git fetch failed: denied" }))).toBe(
      "Last pull failed: git fetch failed: denied",
    );
    expect(linkedSourceSyncNote(git())).toBeNull();
    const html = view({
      sources: [
        git({ syncError: "git fetch failed: denied" }),
        git({
          id: "git-2",
          name: "Broken",
          state: "error",
          problem: "git clone failed: not found",
          lastPulledAt: null,
        }),
      ],
    });
    expect(html).toContain("Git repository · https://github.com/team/notes.git (main)");
    expect(html).toContain("42 notes · pulled ");
    expect(html).toContain("Last pull failed: git fetch failed: denied");
    expect(html).toContain("git clone failed: not found");
    expect(html).toContain(">Refresh</button>");
    expect(html).not.toContain(">Open</button>");
  });

  it("sends the URL and branch, and checks for an empty URL first", async () => {
    const add = vi.fn(async () => ({ source: git({ state: "cloning" }) }));
    const host = api({ addLinkedMemorySource: add });
    expect(await addLinkedSource(host, "git", { remoteUrl: "  " })).toEqual({
      feedback: { tone: "error", text: "Enter the repository URL." },
    });
    expect(add).not.toHaveBeenCalled();
    const outcome = await addLinkedSource(host, "git", {
      remoteUrl: " git@github.com:team/notes.git ",
      branch: " ",
    });
    expect(add).toHaveBeenCalledWith({ kind: "git", remoteUrl: "git@github.com:team/notes.git" });
    expect(outcome.feedback).toEqual({ tone: "success", text: 'Linked "Team notes".' });
    await addLinkedSource(host, "git", { remoteUrl: "https://h/x.git", branch: "wiki" });
    expect(add).toHaveBeenLastCalledWith({
      kind: "git",
      remoteUrl: "https://h/x.git",
      branch: "wiki",
    });
  });

  it("says CoWork's copy is deleted and the repository is not changed on remove", async () => {
    const outcome = await removeLinkedSource(api(), git());
    expect(outcome.feedback?.text).toBe(
      'Unlinked "Team notes". CoWork\'s copy was deleted; the repository was not changed.',
    );
  });
});
