import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  FileChangeGatherer,
  MAX_WAIT_MS,
  QUIET_MS,
  summarizeFileChanges,
  type FileChange,
  type FileChangeBatch,
  type FileChangeType,
} from "../file-changes";

const change = (type: "created" | "modified" | "deleted", path: string): FileChange => ({
  type: `file_${type}`,
  path,
});

describe("FileChangeGatherer", () => {
  let batches: Array<FileChangeBatch & { workspaceId: string }>;
  let gatherer: FileChangeGatherer;

  beforeEach(() => {
    vi.useFakeTimers();
    batches = [];
    gatherer = new FileChangeGatherer((workspaceId, batch) =>
      batches.push({ workspaceId, ...batch }),
    );
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reports thousands of changes once, when the folder is quiet", () => {
    for (let i = 0; i < 3_000; i += 1) {
      gatherer.add("ws", change("modified", `src/${i}.ts`));
      if (i % 1_000 === 0) vi.advanceTimersByTime(QUIET_MS - 1);
    }
    expect(batches).toHaveLength(0);
    vi.advanceTimersByTime(QUIET_MS);
    expect(batches).toHaveLength(1);
    expect(batches[0].net).toHaveLength(3_000);
    vi.advanceTimersByTime(MAX_WAIT_MS * 2);
    expect(batches).toHaveLength(1);
  });

  it("still reports a folder that never gets quiet", () => {
    for (let at = 0; at < MAX_WAIT_MS * 3; at += 500) {
      gatherer.add("ws", change("modified", "render/frame.exr"));
      vi.advanceTimersByTime(500);
    }
    expect(batches).toHaveLength(3);
  });

  it("keeps workspaces apart", () => {
    gatherer.add("one", change("created", "a.ts"));
    vi.advanceTimersByTime(QUIET_MS / 2);
    gatherer.add("two", change("created", "a.ts"));
    vi.advanceTimersByTime(QUIET_MS / 2);
    expect(batches.map(({ workspaceId }) => workspaceId)).toEqual(["one"]);
    vi.advanceTimersByTime(QUIET_MS);
    expect(batches.map(({ workspaceId }) => workspaceId)).toEqual(["one", "two"]);
  });

  it.each<[string, Array<"created" | "modified" | "deleted">, FileChangeType | null]>([
    ["a new file that is written to", ["created", "modified"], "file_created"],
    ["a file that came and went", ["created", "modified", "deleted"], null],
    ["a file saved by replacing it", ["deleted", "created"], "file_modified"],
    ["a file changed and then deleted", ["modified", "deleted"], "file_deleted"],
    ["a file saved twice", ["modified", "modified"], "file_modified"],
  ])("counts %s once", (_name, types, expected) => {
    for (const type of types) gatherer.add("ws", change(type, "a.ts"));
    gatherer.flush();
    expect(batches[0].net).toEqual(expected ? [{ type: expected, path: "a.ts" }] : []);
    // Rules still see each kind of change.
    expect(batches[0].seen.map(({ type }) => type)).toEqual([
      ...new Set(types.map((type) => `file_${type}`)),
    ]);
  });

  it("reports at once when it is flushed, and only once", () => {
    gatherer.add("ws", change("modified", "a.ts"));
    gatherer.flush();
    vi.advanceTimersByTime(MAX_WAIT_MS);
    gatherer.flush();
    expect(batches).toHaveLength(1);
  });
});

describe("summarizeFileChanges", () => {
  const many = (count: number, type: "created" | "modified" | "deleted", folder: string) =>
    Array.from({ length: count }, (_, i) => change(type, `${folder}/${i}.ts`));

  it("says how many, what happened and where", () => {
    expect(
      summarizeFileChanges([
        ...many(2_711, "modified", "src"),
        ...many(120, "modified", "docs"),
        ...many(2, "created", "docs"),
        ...many(3, "modified", "scripts"),
        ...many(1, "modified", "apps"),
        change("modified", "README.md"),
      ]),
    ).toEqual({
      activityType: "file_modified",
      title: "2,838 workspace files changed",
      description:
        "2,836 modified, 2 created in src (2,711), docs (122), scripts (3), 2 more folders",
      counts: { created: 2, modified: 2_836, deleted: 0 },
    });
  });

  it("names the one thing that happened to all of them", () => {
    expect(summarizeFileChanges(many(6, "deleted", "out"))).toMatchObject({
      activityType: "file_deleted",
      title: "6 workspace files deleted",
      description: "6 deleted in out",
    });
  });
});
