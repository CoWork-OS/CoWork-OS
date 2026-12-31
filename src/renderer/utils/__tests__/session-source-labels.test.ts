import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import { sessionSourceLabels } from "../session-source-labels";

function session(id: string, branch: string, title = "Keep one row") {
  return {
    id,
    title,
    task: { id, title, worktreeBranch: branch, sidebarAgentLabel: "Codex" } as Task,
  };
}

describe("source labels for sessions and Library", () => {
  it("adds the real source to duplicate titles without changing unique tabs", () => {
    const sessions = [
      session("first", "review/filter"),
      session("second", "review/set"),
      session("third", "review/set", "Different title"),
    ];
    const tabs = sessionSourceLabels(sessions, true);
    expect(tabs.get("first")).toBe("review/filter · Codex");
    expect(tabs.get("second")).toBe("review/set · Codex");
    expect(tabs.has("third")).toBe(false);
    expect(sessionSourceLabels(sessions).get("third")).toBe("review/set · Codex");
  });
  it("uses a stable identifier when both branch and agent are identical or still loading", () => {
    const sessions = [
      session("first", "review/filter"),
      session("second", "review/filter"),
      { id: "a", title: "Other" },
      { id: "b", title: "Other" },
    ];
    const labels = sessionSourceLabels(sessions, true);
    expect(labels.get("first")).toBe("#first · review/filter · Codex");
    expect(labels.get("second")).toBe("#second · review/filter · Codex");
    expect(labels.get("a")).toBe("#a");
    expect(labels.get("b")).toBe("#b");
  });
});
