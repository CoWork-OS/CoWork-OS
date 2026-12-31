import { describe, expect, it } from "vitest";
import { DEFAULT_RELEASE_CRITERIA, type ReleasePatch } from "../../../shared/release-review";
import { summarizePullRequest } from "../../../shared/pull-request-follow-up";
import { assessRemote, REMOTE_FRESH_MS } from "../remote";

const head = "a".repeat(40);
const target = "b".repeat(40);
const ref = {
  owner: "Acme",
  repo: "orders",
  number: 1,
  url: "https://github.com/Acme/orders/pull/1",
};
const patch = { head, target, branch: "fix", baseBranch: "main" } as ReleasePatch;
const data = {
  ...ref,
  headRefOid: head,
  baseRefOid: target,
  headRefName: "fix",
  baseRefName: "main",
  state: "OPEN",
  statusCheckRollup: [
    { name: "build", status: "COMPLETED", conclusion: "SUCCESS" },
    { context: "test", state: "SUCCESS" },
  ],
};
function observed(
  edits: Record<string, unknown> = {},
  now = 1001,
  repos = ["acme/orders"],
  requiredChecks = ["build", "test"],
) {
  const status = summarizePullRequest({ ...data, ...edits }, ref, 1000)!;
  return assessRemote(
    { status, at: 1000 },
    patch,
    repos,
    { ...DEFAULT_RELEASE_CRITERIA, remote: "checks", requiredChecks },
    now,
  );
}
describe("independent GitHub evidence", () => {
  it("accepts successful check runs and commit statuses for the same head and target", () => {
    expect(observed()).toMatchObject({
      checksPassed: true,
      matches: true,
      merged: false,
      missing: [],
    });
    expect(observed({ state: "MERGED", baseRefOid: head })).toMatchObject({
      checksPassed: true,
      merged: true,
    });
  });
  it("reports merge separately from a pending or failed result", () => {
    expect(
      observed({ state: "MERGED", statusCheckRollup: [{ name: "test", status: "IN_PROGRESS" }] }),
    ).toMatchObject({
      merged: true,
      checksPassed: false,
      summary: expect.stringMatching(/pending/),
    });
    expect(
      observed({
        state: "MERGED",
        statusCheckRollup: [
          ...data.statusCheckRollup,
          { name: "other", status: "COMPLETED", conclusion: "FAILURE" },
        ],
      }),
    ).toMatchObject({
      merged: true,
      checksPassed: false,
      summary: expect.stringMatching(/failed/),
    });
  });
  it.each([
    { headRefOid: target },
    { baseRefOid: head },
    { headRefOid: null },
    { state: "CLOSED" },
    { isDraft: true },
    { baseRefName: "other" },
    { headRefName: "renamed" },
    { reviewDecision: "CHANGES_REQUESTED" },
    { reviewDecision: "REVIEW_REQUIRED" },
    { statusCheckRollup: [] },
    {
      statusCheckRollup: [
        data.statusCheckRollup[0],
        { name: "test", status: "COMPLETED", conclusion: "SKIPPED" },
      ],
    },
    { statusCheckRollup: [...data.statusCheckRollup, null] },
    { statusCheckRollup: Array.from({ length: 501 }, (_, i) => data.statusCheckRollup[i % 2]) },
  ])("rejects incomplete or conflicting observations %#", (edits) =>
    expect(observed(edits).checksPassed).toBe(false),
  );
  it("expires data on either side of the valid time window", () => {
    expect(observed({}, 999).matches).toBe(false);
    expect(observed({}, 1001 + REMOTE_FRESH_MS).matches).toBe(false);
    expect(observed({}, 1000 + REMOTE_FRESH_MS).checksPassed).toBe(true);
  });
  it("requires the correct repository and a nonempty named set", () => {
    expect(observed({}, 1001, ["another/orders"]).matches).toBe(false);
    expect(observed({}, 1001, undefined, []).checksPassed).toBe(false);
    expect(observed({}, 1001, undefined, ["lint"]).missing).toEqual(["lint"]);
  });
});
