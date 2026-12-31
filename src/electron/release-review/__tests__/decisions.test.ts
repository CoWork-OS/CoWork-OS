import { describe, it, expect } from "vitest";
import {
  DEFAULT_RELEASE_CRITERIA,
  type ReleaseBoard,
  type ReleaseFile,
  type ReleaseReviewStamp,
} from "../../../shared/release-review";
import type { WorktreeCheck } from "../../../shared/types";
import {
  codeBinding,
  codeProblem,
  exportBinding,
  noteBinding,
  reconcile,
  requestBinding,
  type StoredReview,
} from "../decisions";
import { hashText } from "../../agent/handoff/snapshot";

const check: WorktreeCheck = {
  revision: "revision-1",
  taskId: "export",
  workspaceId: "shop",
  runId: "once",
  attempt: 1,
  head: "b".repeat(40),
  tree: "d".repeat(40),
  target: "a".repeat(40),
  startingCommit: "a".repeat(40),
  branch: "csv",
  baseBranch: "main",
  environment: "local",
  checkedAt: 10,
  command: "npm test",
  kind: "command",
  passed: true,
  exitCode: 0,
  message: "OK",
  paths: ["export.js"],
};
const file = (name: string): ReleaseFile => ({
  artifactId: name,
  name,
  workspace: "shop",
  task: "export",
  registered: "now",
  hash: hashText(name),
});
function approved() {
  const state: StoredReview = {
    seq: 1,
    draft: {
      criteria: { ...DEFAULT_RELEASE_CRITERIA, remote: "checks", requiredChecks: ["test"] },
      inputId: "orders.csv",
      outputId: "export.csv",
      note: "Reconciled.",
      destination: "Recipient",
      pullRequest: "https://github.com/app/shop/pull/42",
    },
    history: [],
    invitations: [],
  };
  const board: ReleaseBoard = {
    version: "",
    taskId: "export",
    draft: state.draft,
    patch: {
      ...check,
      check: { ...check },
      state: "passed",
      ready: true,
      reason: "",
      mergedLocally: false,
      partial: false,
      hunks: [{ id: "diff", path: "export.js", range: "@@ -1 +1 @@", text: "-old\n+new" }],
      pending: [],
    },
    remote: {
      summary: "Required checks passed",
      matches: true,
      checksPassed: true,
      merged: false,
      lastRead: 100,
      missing: [],
    },
    reviews: [],
    integration: [],
    visual: [],
    invitations: state.invitations,
    history: [],
    requests: [],
    recipes: [],
    inputs: { input: file("orders.csv"), output: file("export.csv") },
    comparisonCurrent: true,
    currentText: "",
    localReady: false,
    delivery: "unknown",
    deployment: "unknown",
    outstanding: [],
  };
  state.accepted = board.accepted = {
    at: 20,
    by: "Owner",
    binding: codeBinding(board),
    revision: check.revision,
    head: check.head,
    target: check.target,
    hunks: ["diff"],
    check: board.patch!.check!,
    integration: [],
    visual: [],
    reviews: [],
  };
  state.comparison = board.comparison = {
    at: 30,
    binding: exportBinding(board),
    input: board.inputs.input!.hash!,
    output: board.inputs.output!.hash!,
    passed: true,
    issues: [],
    examples: [],
    claim: "One order.",
    head: check.head,
    sourceRows: 2,
    uniqueRows: 1,
    outputRows: 1,
    expectedTotal: "100",
    actualTotal: "100",
  };
  reconcile(board, state);
  state.note = board.note = {
    binding: noteBinding(board),
    by: "Owner",
    at: 40,
    destination: board.draft.destination,
    text: board.currentText,
    input: state.comparison.input,
    output: state.comparison.output,
    head: check.head,
  };
  reconcile(board, state);
  expect(board.localReady).toBe(true);
  return { board, state };
}
const review: ReleaseReviewStamp = {
  id: "read",
  by: "Independent reviewer",
  revision: "revision-1",
  verdict: "agrees",
  at: 30,
  paths: ["export.js"],
  omitted: 0,
  returned: [],
  summary: "Check the ordering.",
  status: "done",
  includedCheck: true,
  findings: [],
};

describe("release evidence is independently revocable", () => {
  it.each(["recipient", "text", "remote", "required check", "external request"])(
    "withdraws only the draft after %s changes",
    (field) => {
      const { board, state } = approved();
      const patchBinding = requestBinding(board, "patch");
      const noteBefore = requestBinding(board, "note");
      if (field === "recipient") board.draft.destination = "Different";
      if (field === "text") board.draft.note = "Revised";
      if (field === "remote") board.remote.checksPassed = false;
      if (field === "required check") board.draft.criteria.requiredChecks = ["other"];
      if (field === "external request")
        board.invitations.push({
          id: "invite",
          scope: "evidence",
          by: "Customer",
          binding: "inv",
          issuedAt: 45,
          reply: { at: 50, text: "Please revise." },
        });
      reconcile(board, state);
      expect(board.localReady).toBe(false);
      expect(board.note?.withdrawn).toBeDefined();
      expect(state.accepted?.withdrawn).toBeUndefined();
      expect(state.comparison?.invalidatedAt).toBeUndefined();
      expect(requestBinding(board, "patch")).toBe(patchBinding);
      expect(requestBinding(board, "note")).not.toBe(noteBefore);
      expect(board.history).toHaveLength(1);
    },
  );

  it.each(["input", "output", "currency", "order", "column"])(
    "invalidates the file claim for a changed %s without reopening code",
    (field) => {
      const { board, state } = approved();
      if (field === "input" || field === "output")
        board.inputs[field]!.hash = hashText("replacement");
      if (field === "currency") board.draft.criteria.currency = "GBP";
      if (field === "order") board.draft.criteria.ordered = false;
      if (field === "column") board.draft.criteria.keyColumn = "other";
      reconcile(board, state);
      expect(board.currentText).toBe(board.draft.note);
      expect(board.comparisonCurrent).toBe(false);
      expect(board.note?.withdrawn).toBeDefined();
      expect(board.accepted?.withdrawn).toBeUndefined();
      expect(board.history).toHaveLength(2);
    },
  );

  it("never revives a withdrawn decision when the old bytes return", () => {
    const { board, state } = approved();
    const before = board.version;
    board.inputs.output!.hash = "changed";
    reconcile(board, state);
    board.inputs.output!.hash = state.comparison!.output;
    reconcile(board, state);
    expect(board.version).not.toBe(before);
    expect(board.comparisonCurrent).toBe(false);
    expect(board.localReady).toBe(false);
    expect(board.history).toHaveLength(2);
  });

  it("keeps local acceptance across the exact merge and still requires fresh CI", () => {
    const { board, state } = approved();
    board.patch!.mergedLocally = true;
    reconcile(board, state);
    expect(board.localReady).toBe(true);
    board.remote.checksPassed = false;
    reconcile(board, state);
    board.remote.checksPassed = true;
    reconcile(board, state);
    expect(board.accepted?.withdrawn).toBeUndefined();
    expect(board.localReady).toBe(false);
    expect(board.note?.withdrawn).toBeDefined();
    expect(board.history).toHaveLength(1);
  });

  it("requires a fresh acceptance after a new check, including a pass on the same head", () => {
    const { board, state } = approved();
    board.patch!.check!.checkedAt++;
    reconcile(board, state);
    expect(board.accepted?.withdrawn).toBeDefined();
    expect(board.note?.withdrawn).toBeDefined();
    expect(board.comparisonCurrent).toBe(true);
  });

  it("requires a decisive opinion on this revision and waits for pending reviews", () => {
    const { board } = approved();
    board.draft.criteria.includeReview = true;
    board.reviews = [
      { ...review, revision: "old" },
      { ...review, verdict: "cant_tell" },
    ];
    expect(codeProblem(board)).toMatch(/second opinion/);
    board.reviews.push({ ...review });
    expect(codeProblem(board)).toBeUndefined();
    board.reviews.push({ ...review, status: "running" });
    expect(codeProblem(board)).toMatch(/Wait/);
  });

  it("reopens the code for missing recipe evidence", () => {
    const { board, state } = approved();
    board.recipe = {
      id: "saved",
      name: "Order release",
      command: check.command,
      commandHash: hashText(check.command),
      criteria: board.draft.criteria,
      dependencies: [{ project: "API", workspaceId: "api" }],
      visualSteps: [{ route: "/orders", gesture: "Export", expected: "Download" }],
    };
    expect(codeProblem(board)).toContain("API");
    board.recipe.dependencies = [];
    expect(codeProblem(board)).toContain("Export");
    board.recipe.commandHash = hashText("other test");
    expect(codeProblem(board)).toContain("same check");
    reconcile(board, state);
    expect(board.accepted?.withdrawn).toBeDefined();
    expect(board.note?.withdrawn).toBeDefined();
  });
});
