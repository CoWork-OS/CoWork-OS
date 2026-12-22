/**
 * The in-app memory folder filter serves a ref only by its exact listed name, so a case-changed
 * path (`BOTS/x.md`, `Swarms/y/notes.md`) cannot open another bot's or swarm's file on a
 * case-insensitive file system.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defaultMemoryRecallDeps, memoryRepoRecallSource } from "../MemoryRecall";
import { MemoryRepoService } from "../repo/MemoryRepoService";
import { runWithMemoryRepoAccess } from "../../security/memory-repo-access";

const FILES: Record<string, string> = {
  "MEMORY.md": "- Shared rule\n",
  "bots/mine.md": "- Own bot note\n",
  "bots/other.md": "- Other bot note\n",
  "swarms/goal-a/notes.md": "- Own swarm note\n",
  "swarms/goal-b/notes.md": "- Other swarm note\n",
};

/** Reads ignore case, like the default macOS and Windows file systems. */
function fakeService() {
  return {
    root: "/nonexistent/memory",
    isReady: () => true,
    listFiles: async () => Object.keys(FILES).sort(),
    readFile: async (file: string) => {
      const match = Object.keys(FILES).find((name) => name.toLowerCase() === file.toLowerCase());
      return match ? FILES[match] : null;
    },
  };
}

describe("memoryRepoRecallSource", () => {
  afterEach(() => {
    MemoryRepoService.setInstance(null);
  });

  it("reads only exact members of the filtered listing", async () => {
    const source = memoryRepoRecallSource(fakeService(), (file) => file !== "bots/other.md");
    expect(await source.readFile("MEMORY.md")).toBe(FILES["MEMORY.md"]);
    expect(await source.readFile("bots/other.md")).toBeNull();
    expect(await source.readFile("BOTS/other.md")).toBeNull();
    expect(await source.readFile("memory.md")).toBeNull();
  });

  it("keeps a task to its own bot and swarm files whatever the case of the ref", async () => {
    MemoryRepoService.setInstance(fakeService() as unknown as MemoryRepoService);
    const scope = { readAllowed: true, swarmPrefix: "swarms/goal-a", botFile: "bots/mine.md" };
    await runWithMemoryRepoAccess(scope, async () => {
      const repo = defaultMemoryRecallDeps().memoryRepo?.();
      expect(repo).toBeTruthy();
      expect(await repo!.readFile("bots/mine.md")).toBe(FILES["bots/mine.md"]);
      expect(await repo!.readFile("swarms/goal-a/notes.md")).toBe(FILES["swarms/goal-a/notes.md"]);
      for (const ref of [
        "bots/other.md",
        "BOTS/other.md",
        "Bots/Other.md",
        "swarms/goal-b/notes.md",
        "Swarms/goal-b/notes.md",
        "SWARMS/GOAL-B/NOTES.md",
      ]) {
        expect(await repo!.readFile(ref)).toBeNull();
      }
    });
  });
});
