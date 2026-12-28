import { expect, it } from "vitest";
import { SIDEBAR_WORKSPACE_SETTINGS_KEY, showProjectsInSidebar } from "../sidebar-shown-projects";

const show = (saved: string | null, ids: string[]) => {
  let value = saved;
  showProjectsInSidebar(ids, {
    getItem: () => value,
    setItem: (key, next) => {
      expect(key).toBe(SIDEBAR_WORKSPACE_SETTINGS_KEY);
      value = next;
    },
  });
  return value;
};

it("adds projects to the ones the sidebar shows and keeps the other settings", () => {
  expect(JSON.parse(show(null, ["a"])!)).toEqual({ visibleWorkspaceIds: ["a"] });
  const saved = JSON.stringify({ visibleWorkspaceIds: ["a"], labels: { a: "Mine" } });
  expect(JSON.parse(show(saved, ["a", "b"])!)).toEqual({
    visibleWorkspaceIds: ["a", "b"],
    labels: { a: "Mine" },
  });
  const older = JSON.stringify({ pinnedWorkspaceIds: ["p"] });
  expect(JSON.parse(show(older, ["b"])!).visibleWorkspaceIds).toEqual(["p", "b"]);
  expect(show("not json", ["b"])).toBe("not json");
});
