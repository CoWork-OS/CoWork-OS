import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { load } from "js-yaml";
import { MAX_ATTEMPTS, decide } from "./rerun-unassigned-jobs.mjs";

// Shapes copied from the API's answers for run 51344862458, which failed on main because
// Build (macos-latest) never got a runner.
const NO_RUNNER = [
  {
    annotation_level: "failure",
    message: "The job was not acquired by Runner of type hosted even after multiple attempts",
  },
  {
    annotation_level: "notice",
    message:
      "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.",
  },
];
const passed = { id: 1, name: "Lint", conclusion: "success", runner_id: 7, steps: [{}] };
const skipped = { id: 2, name: "Evals", conclusion: "skipped", runner_id: 0, steps: [] };
const unassigned = {
  id: 3,
  name: "Build (macos-latest)",
  conclusion: "cancelled",
  runner_id: 0,
  steps: [],
};

function input(overrides = {}) {
  return {
    run: { id: 10, conclusion: "failure", run_attempt: 1, head_sha: "abc", ...overrides.run },
    jobs: overrides.jobs ?? [passed, skipped, unassigned],
    annotationsByJob: overrides.annotationsByJob ?? new Map([[3, NO_RUNNER]]),
    branchTip: "branchTip" in overrides ? overrides.branchTip : "abc",
    newestRunId: overrides.newestRunId ?? 10,
  };
}

test("re-runs when the only unsuccessful jobs never got a runner", () => {
  const decision = decide(input());
  assert.equal(decision.rerun, true);
  assert.match(decision.reason, /Build \(macos-latest\)/);
});

test("leaves a run alone when another job really failed", () => {
  const failed = { id: 4, name: "Tests (3/4)", conclusion: "failure", runner_id: 8, steps: [{}] };
  const decision = decide(input({ jobs: [passed, unassigned, failed] }));
  assert.equal(decision.rerun, false);
  assert.match(decision.reason, /Tests \(3\/4\)/);
});

test("leaves a job alone that someone cancelled while it waited", () => {
  const annotationsByJob = new Map([[3, [{ message: "The run was canceled by @someone." }]]]);
  assert.equal(decide(input({ annotationsByJob })).rerun, false);
  assert.equal(decide(input({ annotationsByJob: new Map() })).rerun, false);
});

test("leaves a job alone that was cancelled after it started", () => {
  const started = { ...unassigned, runner_id: 9, steps: [{}] };
  assert.equal(decide(input({ jobs: [passed, started] })).rerun, false);
});

test("leaves cancelled and superseded runs alone", () => {
  assert.equal(decide(input({ run: { conclusion: "cancelled" } })).rerun, false);
  assert.equal(decide(input({ branchTip: "def" })).rerun, false);
  assert.equal(decide(input({ branchTip: null })).rerun, false);
  assert.equal(decide(input({ newestRunId: 11 })).rerun, false);
});

test("stops after the last attempt", () => {
  assert.equal(decide(input({ run: { run_attempt: MAX_ATTEMPTS - 1 } })).rerun, true);
  assert.equal(decide(input({ run: { run_attempt: MAX_ATTEMPTS } })).rerun, false);
});

test("the workflow follows workflows that exist", () => {
  const folder = new URL("../../.github/workflows/", import.meta.url);
  const read = (name) => load(readFileSync(new URL(name, folder), "utf8"));
  const names = readdirSync(folder)
    .filter((name) => name.endsWith(".yml"))
    .map((name) => read(name).name);
  const followed = read("rerun-unassigned-jobs.yml").on.workflow_run.workflows;
  assert.deepEqual(followed, ["CI", "macOS Tests", "Installers"]);
  assert.deepEqual(
    followed.filter((name) => !names.includes(name)),
    [],
  );
});

test("the workflow uses the same limit and never checks out the run's own code", () => {
  const file = new URL("../../.github/workflows/rerun-unassigned-jobs.yml", import.meta.url);
  const { rerun } = load(readFileSync(file, "utf8")).jobs;
  assert.ok(rerun.if.includes(`run_attempt < ${MAX_ATTEMPTS}`));
  const checkout = rerun.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
  assert.equal(checkout.with.ref, undefined);
  assert.equal(checkout.with.repository, undefined);
});
