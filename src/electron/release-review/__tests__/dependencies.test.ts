import { describe, expect, it, vi } from "vitest";
import type { Task } from "../../../shared/types";
import type { StoredReview } from "../decisions";
import { dependencies, type DependencySources } from "../dependencies";

vi.mock("../code", () => ({
  inspectPatch: async () => ({
    mergedLocally: true,
    revision: "client-rev",
    check: { command: "node --test" },
  }),
  releaseReviews: async () => [],
}));

const task = { id: "client", workspaceId: "client-project" } as Task;
const visual = {
  id: "first",
  taskId: task.id,
  branch: "counter",
  head: "sha",
  revision: "older-check",
  contentKey: "snapshot",
  route: "/count",
  gesture: "Click",
  expected: "One",
  verdict: "passed",
  createdAt: 1,
  reviewedAt: 2,
  start: {},
  result: {},
};
const api = {
  taskId: "api",
  project: "API",
  status: "passed",
  currentRevision: "client-rev",
  revision: "api-rev",
};
const state = {
  draft: {},
  accepted: { visual: [visual], integration: [api] },
} as unknown as StoredReview;

async function inspect(entries: unknown[], targets: unknown[], stored = state) {
  const sources = {
    host: { getWorkspaceById: () => ({ id: task.workspaceId }) },
    visual: { history: () => [...entries] },
    branches: {
      evidence: async () => ({
        checkout: {
          taskId: task.id,
          branch: "counter",
          head: "sha",
          revision: "client-rev",
          contentKey: "snapshot",
        },
        targets,
      }),
    },
  } as unknown as DependencySources;
  return (await dependencies(sources, task, vi.fn(), stored)).evidence;
}

describe("release dependencies after a merge", () => {
  it("uses the current linked result and checks stable screen keys without copying private images", async () => {
    const result = await inspect(
      [visual],
      [{ ...api, status: "stale", currentRevision: undefined }],
    );
    expect(result.integration[0].status).toBe("stale");
    expect(result.visual[0]).toMatchObject({ status: "passed", currentRevision: "client-rev" });
    expect(result.visual[0]).not.toHaveProperty("start");
    expect(result.visual[0]).not.toHaveProperty("contentKey");
    expect(result.recipeCommandHash).toHaveLength(64);
    const changed = await inspect([{ ...visual, contentKey: "different" }], [api]);
    expect(changed.visual[0].status).toBe("stale");
  });
  it("never revives removed evidence from a prior acceptance", async () => {
    expect((await inspect([], [api])).evidenceError).toContain("screens");
    expect((await inspect([visual], [])).evidenceError).toContain("project");
  });
  it("checks all actual dependencies even before the first human acceptance", async () => {
    const result = await inspect(
      [visual, { ...visual, id: "second", createdAt: 3, verdict: "failed" }],
      [{ ...api, status: "unavailable" }],
      { draft: {} } as StoredReview,
    );
    expect(result.visual).toHaveLength(1);
    expect(result.visual[0].status).toBe("failed");
    expect(result.integration[0].status).toBe("unavailable");
  });
});
