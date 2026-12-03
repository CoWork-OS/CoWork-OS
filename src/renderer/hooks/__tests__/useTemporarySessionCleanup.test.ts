import { describe, expect, it } from "vitest";
import type { Task } from "../../../shared/types";
import {
  temporarySessionsToDelete,
  withoutDeletedTemporarySession,
} from "../useTemporarySessionCleanup";
import { sessionMentionCandidates } from "../../utils/session-mentions";
import { buildSessionItems } from "../../components/CommandMenu/command-menu-model";

const t = (id: string, status: Task["status"], temporary = true) =>
  ({
    id,
    title: `Session ${id}`,
    status,
    workspaceId: "w",
    prompt: "",
    createdAt: 1,
    updatedAt: 1,
    agentConfig: temporary ? { temporary: true } : {},
  }) as Task;

describe("temporary sessions", () => {
  it("are deleted once left and no longer working, never while open", () => {
    const tasks = [
      t("a", "completed"),
      t("b", "executing"),
      t("c", "completed", false),
      t("d", "paused"),
    ];
    const left = new Set(["a", "b", "c", "d", "gone"]);
    expect(temporarySessionsToDelete(left, tasks, null)).toEqual(["a", "d"]);
    expect(temporarySessionsToDelete(left, tasks, "a")).toEqual(["d"]);
  });

  it("leave the list with the sub-agent tasks they started", () => {
    const child = (id: string, parentTaskId: string) =>
      ({ ...t(id, "completed", false), parentTaskId }) as Task;
    const tasks = [
      child("grandchild", "child"),
      t("a", "completed"),
      child("child", "a"),
      t("b", "completed", false),
      child("other", "b"),
    ];
    expect(withoutDeletedTemporarySession(tasks, "a").map((task) => task.id)).toEqual([
      "b",
      "other",
    ]);
  });

  it("can't be mentioned or found in the command menu", () => {
    const tasks = [t("a", "completed"), t("b", "completed", false)];
    expect(sessionMentionCandidates(tasks, { query: "" }).map((c) => c.id)).toEqual(["b"]);
    expect(buildSessionItems(tasks, "Session", 10).map((item) => item.id)).toEqual(["session:b"]);
  });
});
