import { describe, expect, it } from "vitest";
import type { TaskEvent } from "../../../shared/types";
import {
  eventChangesArtifact,
  latestArtifactWrite,
  normalizeWorkspacePathKey,
} from "../artifact-revisions";

function event(
  type: TaskEvent["type"],
  payload: Record<string, unknown>,
  id = "change",
): TaskEvent {
  return { type, payload, id, taskId: "studio", timestamp: 123 } as TaskEvent;
}

describe("artifact revisions", () => {
  it("uses the same key for the panel, absolute and relative references in a workspace", () => {
    expect(normalizeWorkspacePathKey("/work/", "/work/April/Notes.md")).toBe("April/Notes.md");
    expect(normalizeWorkspacePathKey("/work", "./April/Notes.md")).toBe("April/Notes.md");
    expect(normalizeWorkspacePathKey("C:\\work", "C:\\work\\April\\Notes.md")).toBe(
      "April/Notes.md",
    );
    expect(normalizeWorkspacePathKey("/work", "/work-2/April/Notes.md")).toBe(
      "/work-2/April/Notes.md",
    );
  });

  it("keeps the active editor stable for a different file, task, file read or unrelated turn", () => {
    const original = event("file_created", { path: "April/Notes.md" }, "original");
    const events = [
      original,
      event("file_modified", { path: "March/Notes.md" }),
      event("file_modified", { path: "/other/April/Notes.md" }),
      event("file_modified", { path: "Notes.md" }),
      event("tool_result", { path: "April/Notes.md" }),
      { ...event("file_modified", { path: "April/Notes.md" }), taskId: "other" },
      event("task_completed", { result: "All done" }),
    ];
    expect(latestArtifactWrite(events, "studio", "/work/April/Notes.md", "/work")).toBe(
      "123:original",
    );
  });

  it("follows a direct write, rename, undo or explicit completion output for the open file", () => {
    for (const change of [
      event("file_modified", { path: "/work/April sales.csv" }),
      event("file_modified", { from: "data.csv", to: "April sales.csv" }),
      event("turn_changes_undone", { files: ["April sales.csv"] }),
      event("turn_changes_undone", { part: "change", files: ["April sales.csv"] }),
      event("timeline_group_finished", {
        legacyType: "task_completed",
        outputSummary: { created: ["April sales.csv"] },
      }),
      event("file_deleted", { path: "April sales.csv" }),
      event("task_completed", { outputSummary: { created: ["April sales.csv"] } }),
    ]) {
      expect(eventChangesArtifact(change, "April sales.csv", "/work")).toBe(true);
    }
    expect(latestArtifactWrite([], "studio", "April sales.csv", "/work")).toBeNull();
  });
});
