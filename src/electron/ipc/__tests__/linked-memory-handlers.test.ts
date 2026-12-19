import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ ipcMain: { handle: vi.fn() } }));

import { IPC_CHANNELS } from "../../../shared/types";
import type {
  LinkedMemorySettings,
  LinkedMemorySourceKind,
} from "../../../shared/linked-memory-types";
import { LinkedMemoryRegistry } from "../../memory/linked/LinkedMemoryRegistry";
import { normalizeLinkedMemorySettings } from "../../settings/linked-memory-settings";
import { createLinkedMemoryIpcHandlers } from "../linked-memory-handlers";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "linked-ipc-")));
  tempDirs.push(dir);
  return dir;
}

describe("linked memory IPC handlers", () => {
  let stored: LinkedMemorySettings;
  let listeners: Array<(settings: LinkedMemorySettings) => void>;
  // Built on first use, after the first save, as the process-wide registry is.
  let registry: LinkedMemoryRegistry | null;
  let picked: string | null;
  let pickKinds: LinkedMemorySourceKind[];
  let opened: string[];
  let revealed: string[];
  let handlers: ReturnType<typeof createLinkedMemoryIpcHandlers>;
  let notes: string;

  beforeEach(() => {
    stored = { sources: [] };
    listeners = [];
    picked = null;
    pickKinds = [];
    opened = [];
    revealed = [];
    notes = tempDir();
    fs.writeFileSync(path.join(notes, "Falcon.md"), "# Falcon\nThe Falcon budget is 40k.");
    registry = null;
    const makeRegistry = () =>
      new LinkedMemoryRegistry({
        loadSettings: () => stored,
        onSettingsSaved: (fn) => {
          listeners.push(fn);
          return () => undefined;
        },
        watch: false,
      });
    handlers = createLinkedMemoryIpcHandlers({
      registry: () => (registry ??= makeRegistry()),
      loadSettings: () => stored,
      saveSettings: (settings) => {
        stored = normalizeLinkedMemorySettings(settings);
        for (const listener of listeners) listener(stored);
        return stored;
      },
      pickPath: async (kind) => {
        pickKinds.push(kind);
        return picked;
      },
      openPath: async (target) => {
        opened.push(target);
        return "";
      },
      revealPath: (target) => revealed.push(target),
      memoryFolderReady: () => true,
      checkRateLimit: () => undefined,
      now: () => 42,
    });
  });

  afterEach(async () => {
    await registry?.dispose();
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  const call = (channel: string, payload?: unknown) => handlers[channel](payload);

  it("adds a folder chosen in the picker, defaulting the name", async () => {
    picked = notes;
    const result = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string; name: string; path: string; kind: string; createdAt: number };
    };
    expect(pickKinds).toEqual(["folder"]);
    expect(result.source).toMatchObject({
      name: path.basename(notes),
      path: notes,
      kind: "folder",
      createdAt: 42,
    });
    // The new source is running at once, not reported as off.
    expect((result.source as { state?: string }).state).not.toBe("off");
    expect(stored.sources).toHaveLength(1);
    const list = (await call(IPC_CHANNELS.LINKED_MEMORY_LIST)) as {
      sources: unknown[];
      memoryFolderReady: boolean;
    };
    expect(list.sources).toHaveLength(1);
    expect(list.memoryFolderReady).toBe(true);
  });

  it("returns cancelled, path problems and duplicates without saving", async () => {
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })).toEqual({
      cancelled: true,
    });
    picked = notes;
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "obsidian" })).toEqual({
      error: "That folder is not an Obsidian vault (it has no .obsidian folder).",
    });
    expect(stored.sources).toHaveLength(0);
    await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder", name: "Notes" });
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })).toEqual({
      error: 'That location is already linked as "Notes".',
    });
  });

  it("never takes a path from the renderer", async () => {
    await expect(
      call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder", path: "/etc" }),
    ).rejects.toThrow();
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "notion" })).rejects.toThrow();
  });

  it("updates, refreshes, test-searches, opens and removes a source", async () => {
    picked = path.join(notes, "Falcon.md");
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, {
      kind: "markdown_file",
    })) as { source: { id: string } };
    const id = added.source.id;

    const updated = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, {
      id,
      name: "  Falcon notes ",
      pinInPrompt: true,
      workspaceIds: ["ws-1"],
    })) as { source: { name: string; pinInPrompt?: boolean; workspaceIds?: string[] } };
    expect(updated.source).toMatchObject({
      name: "Falcon notes",
      pinInPrompt: true,
      workspaceIds: ["ws-1"],
    });

    const refreshed = (await call(IPC_CHANNELS.LINKED_MEMORY_REFRESH, { id })) as {
      source: { state: string; files: number };
    };
    expect(refreshed.source).toMatchObject({ state: "ready", files: 1 });

    const search = (await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, {
      id,
      query: "falcon budget",
    })) as { hits: Array<{ file: string; snippet: string }> };
    expect(search.hits[0]).toMatchObject({ file: "Falcon.md" });
    expect(search.hits[0].snippet).toContain("40k");

    await call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id });
    expect(revealed).toEqual([path.join(notes, "Falcon.md")]);

    const off = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, { id, enabled: false })) as {
      source: { state: string };
    };
    expect(off.source.state).toBe("off");
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_TEST_SEARCH, { id, query: "falcon" })).toEqual({
      error: "Turn the source on to search it.",
    });

    expect(await call(IPC_CHANNELS.LINKED_MEMORY_REMOVE, { id })).toEqual({ success: true });
    expect(stored.sources).toEqual([]);
    // Only the link goes; the file stays.
    expect(fs.existsSync(path.join(notes, "Falcon.md"))).toBe(true);
    expect(await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, { id, enabled: true })).toEqual({
      error: "That source is no longer linked.",
    });
  });

  it("opens a folder source in Finder", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    await call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id: added.source.id });
    expect(opened).toEqual([notes]);
  });

  it("does not open a folder swapped for a symlink after it was linked", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "linked-elsewhere-"));
    fs.rmSync(notes, { recursive: true });
    fs.symlinkSync(elsewhere, notes);
    await expect(call(IPC_CHANNELS.LINKED_MEMORY_OPEN, { id: added.source.id })).rejects.toThrow(
      /symbolic link/,
    );
    expect(opened).toEqual([]);
  });

  it("does not pin a folder source", async () => {
    picked = notes;
    const added = (await call(IPC_CHANNELS.LINKED_MEMORY_ADD, { kind: "folder" })) as {
      source: { id: string };
    };
    const updated = (await call(IPC_CHANNELS.LINKED_MEMORY_UPDATE, {
      id: added.source.id,
      pinInPrompt: true,
    })) as { source: { pinInPrompt?: boolean } };
    expect(updated.source.pinInPrompt).toBeUndefined();
  });
});
