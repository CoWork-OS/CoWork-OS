import { describe, expect, it } from "vitest";
import {
  DEFAULT_RELEASE_CRITERIA,
  type ReleaseBoard,
  type ReviewRecipe,
} from "../../../../shared/release-review";
import { previewRecipe } from "../recipe-preview";

const step = { route: "/start", gesture: "Click Add one", expected: "Count is one" };
const recipe: ReviewRecipe = {
  id: "counter",
  name: "Counter",
  command: "node --test",
  commandHash: "exact",
  criteria: { ...DEFAULT_RELEASE_CRITERIA, includeReview: true },
  dependencies: [{ workspaceId: "api", project: "Counter API" }],
  visualSteps: [step],
};
const board = {
  patch: { revision: "client-v2", ready: true, check: { passed: true } },
  recipeCommandHash: "exact",
  reviews: [{ revision: "client-v2", status: "done", verdict: "agrees" }],
  integration: [
    { workspaceId: "api", revision: "api-v7", currentRevision: "client-v2", status: "passed" },
  ],
  visual: [{ ...step, currentRevision: "client-v2", status: "passed" }],
} as ReleaseBoard;

describe("saved review dry run", () => {
  it("uses the current revision and distinct project identity without changing the saved draft", () => {
    const snapshot = JSON.stringify([board, recipe]);
    expect(previewRecipe(board, recipe).missing).toBe(0);
    const result = previewRecipe(
      { ...board, recipeCommandHash: "other", reviews: [], integration: [], visual: [] },
      recipe,
    );
    expect(result.missing).toBe(4);
    expect(result.projects[0].issue).toBe("Missing link");
    expect(result.steps[0].proof).toBeUndefined();
    expect(JSON.stringify([board, recipe])).toBe(snapshot);
  });
  it("marks previously passing screenshots and API checks stale after a rerun", () => {
    const result = previewRecipe(
      { ...board, patch: { ...board.patch!, revision: "client-v3" } },
      recipe,
    );
    expect(result.missing).toBe(3);
    expect(result.steps[0].passed).toBe(false);
    expect(result.projects[0].issue).toBe("stale");
  });
  it.each(["route", "expected", "gesture"])("matches the exact saved %s", (field) => {
    const result = previewRecipe(board, {
      ...recipe,
      visualSteps: [{ ...step, [field]: "different" }],
    });
    expect(result.steps[0].proof).toBeUndefined();
    expect(result.missing).toBe(1);
  });
});
