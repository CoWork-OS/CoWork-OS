#!/usr/bin/env node
// Re-runs a CI run that is red only because GitHub had no runner to give it.
//
// A hosted job that waits about 15 minutes without getting a runner ends as "cancelled" and
// fails the whole run, although nothing in it ran. This happens mostly to macOS jobs.
// .github/workflows/rerun-unassigned-jobs.yml calls this script after each failed run of CI,
// macOS Tests or Installers.
//
// A run with any other failed or cancelled job is left alone: re-running "failed jobs" would
// re-run that one too and could hide a flaky test.
//
// Usage: node scripts/ci/rerun-unassigned-jobs.mjs <run-id> [--dry-run]
// Needs the gh CLI, signed in or with GH_TOKEN set, and GITHUB_REPOSITORY (owner/name).

import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/** The first attempt plus three automatic re-runs. The workflow's `if` repeats this limit. */
export const MAX_ATTEMPTS = 4;

const NO_RUNNER_MESSAGE = /not acquired by Runner/i;
const SETTLED_WELL = new Set(["success", "skipped", "neutral"]);

/** True when GitHub gave up on the job before any runner picked it up. */
export function neverGotRunner(job, annotations) {
  return (
    job.conclusion === "cancelled" &&
    !job.runner_id &&
    (job.steps ?? []).length === 0 &&
    annotations.some(({ message }) => NO_RUNNER_MESSAGE.test(message ?? ""))
  );
}

/**
 * Decides whether to re-run, with the reason for the log.
 *
 * `branchTip` is the commit the run's branch points to now, or null if the branch is gone.
 * `newestRunId` is the newest run of the same workflow, event and commit. Re-running an older
 * run of a pull request would cancel the newer one through the workflow's concurrency group.
 */
export function decide({ run, jobs, annotationsByJob, branchTip, newestRunId }) {
  const skip = (reason) => ({ rerun: false, reason });
  if (run.conclusion !== "failure") return skip(`the run ended as ${run.conclusion}`);
  if (run.run_attempt >= MAX_ATTEMPTS) return skip(`attempt ${run.run_attempt} was the last one`);

  const unsuccessful = jobs.filter((job) => !SETTLED_WELL.has(job.conclusion));
  if (unsuccessful.length === 0) return skip("no job failed");
  const real = unsuccessful.filter(
    (job) => !neverGotRunner(job, annotationsByJob.get(job.id) ?? []),
  );
  if (real.length > 0) {
    return skip(`these jobs need a look: ${real.map((job) => job.name).join(", ")}`);
  }

  if (branchTip !== run.head_sha) return skip("the branch has moved on or is gone");
  if (newestRunId !== run.id) return skip("a newer run covers the same commit");
  return {
    rerun: true,
    reason: `no runner for: ${unsuccessful.map((job) => job.name).join(", ")}`,
  };
}

function gh(args) {
  return execFileSync("gh", ["api", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const getJson = (path) => JSON.parse(gh([path]));

/** Reads every page of a list that the API wraps in an object, such as `{ jobs: [...] }`. */
function getAll(path, key) {
  const items = [];
  for (let page = 1; ; page += 1) {
    const batch = getJson(`${path}?per_page=100&page=${page}`)[key];
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

function readBranchTip(run) {
  if (!run.head_repository || !run.head_branch) return null;
  const branch = run.head_branch.split("/").map(encodeURIComponent).join("/");
  try {
    return getJson(`repos/${run.head_repository.full_name}/git/ref/heads/${branch}`).object.sha;
  } catch (error) {
    if (String(error.stderr).includes("HTTP 404")) return null;
    throw error;
  }
}

function main(argv) {
  const dryRun = argv.includes("--dry-run");
  const runId = argv.find((arg) => /^\d+$/.test(arg));
  const repo = process.env.GITHUB_REPOSITORY;
  if (!runId || !repo) {
    throw new Error("Usage: GITHUB_REPOSITORY=<owner/name> rerun-unassigned-jobs.mjs <run-id>");
  }

  const base = `repos/${repo}/actions`;
  const run = getJson(`${base}/runs/${runId}`);
  const jobs = getAll(`${base}/runs/${runId}/attempts/${run.run_attempt}/jobs`, "jobs");
  const annotationsByJob = new Map(
    jobs
      .filter((job) => job.conclusion === "cancelled")
      .map((job) => [job.id, getJson(`repos/${repo}/check-runs/${job.id}/annotations`)]),
  );
  const newest = getJson(
    `${base}/workflows/${run.workflow_id}/runs` +
      `?head_sha=${run.head_sha}&event=${run.event}&per_page=1`,
  ).workflow_runs[0];

  const decision = decide({
    run,
    jobs,
    annotationsByJob,
    branchTip: readBranchTip(run),
    newestRunId: newest?.id,
  });
  const label = `Run ${runId}, attempt ${run.run_attempt}`;
  if (!decision.rerun) {
    console.log(`${label}: left as is, because ${decision.reason}.`);
    return;
  }
  if (!dryRun) gh(["--method", "POST", `${base}/runs/${runId}/rerun-failed-jobs`]);
  console.log(`${label}: ${dryRun ? "would re-run" : "re-running"}, ${decision.reason}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
