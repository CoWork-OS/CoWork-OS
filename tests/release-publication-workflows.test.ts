import fs from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const yaml = require("js-yaml");
type Step = {
  id?: string;
  name?: string;
  run?: string;
  if?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  "continue-on-error"?: boolean;
};
type Job = {
  permissions?: Record<string, string>;
  "timeout-minutes"?: number;
  name?: string;
  steps: Step[];
  needs?: string[];
  if?: string;
  env: Record<string, string>;
};
type Workflow = {
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
  concurrency: { group: string; "cancel-in-progress": boolean };
};
const read = (name: string) =>
  yaml.load(fs.readFileSync(`.github/workflows/${name}`, "utf8")) as Workflow;
const release = read("release.yml");
const recovery = read("recover-registry-publication.yml");
const commands = (job: Job) => job.steps.map((step: Step) => step.run || "").join("\n");

describe("registry publication workflow contracts", () => {
  it("uses the same token-free npm setup for release and recovery", () => {
    for (const [workflow, job] of [
      [release, release.jobs["publish-npm"]],
      [recovery, recovery.jobs.recover],
    ] as const) {
      expect((job.permissions ?? workflow.permissions)?.["id-token"]).toBe("write");
      expect(JSON.stringify(workflow)).not.toContain("secrets.NPM_TOKEN");
      expect(job.steps.some((step) => step.with?.["registry-url"])).toBe(false);
      expect(job["timeout-minutes"]).toBeGreaterThan(40);
    }
  });

  it("serializes release and recovery for the same repository/tag without cancellation", () => {
    expect(release.concurrency["cancel-in-progress"]).toBe(false);
    expect(recovery.concurrency["cancel-in-progress"]).toBe(false);
    expect(release.concurrency.group.replace("github.ref_name", "inputs.tag")).toBe(
      recovery.concurrency.group,
    );
  });

  it("builds only when first preparation is explicitly allowed, and smokes the saved bytes", () => {
    const prepare = release.jobs["prepare-registry"];
    expect(prepare.needs).toEqual(["release", "release-linux-server"]);
    const restore = prepare.steps.find((step: Step) => step.id === "restore");
    expect(restore?.run).toBe("node scripts/release/package-bundle.mjs restore --allow-missing");
    for (const step of prepare.steps.filter((s: Step) =>
      /npm ci|npm run build|package-bundle.mjs prepare/.test(s.run || ""),
    )) {
      expect(step.if).toBe("steps.restore.outputs.restored != 'true'");
    }
    expect(prepare.steps.at(-1)?.run).toBe("node scripts/release/smoke-bundle.mjs");
    expect(prepare.steps.at(-1)?.if).toBeUndefined();
  });

  it("keeps the job and step names that decide whether a later attempt may build", () => {
    // stoppedBeforeRetain() in package-bundle.mjs reads these names from the job history. After
    // a rename it refuses every later attempt, so change them in both places.
    const prepare = release.jobs["prepare-registry"];
    expect(prepare.name).toBe("Prepare registry packages");
    const names = prepare.steps.map((step: Step) => step.name);
    const retain = names.indexOf("Retain and verify exact registry packages");
    expect(retain).toBeGreaterThan(0);
    expect(prepare.steps[retain].run).toBe("node scripts/release/package-bundle.mjs prepare");
    expect(commands(prepare).match(/package-bundle\.mjs prepare/g)).toHaveLength(1);
  });

  it.each(["publish-npm", "publish-github-packages"])(
    "%s consumes the bundle and validates prerequisites",
    (id) => {
      const job = release.jobs[id];
      expect(job.needs).toEqual(["prepare-registry"]);
      expect(commands(job)).not.toMatch(/npm (ci|pack|publish)|npm run build/);
      const runs = job.steps.filter((s: Step) => s.run).map((s: Step) => s.run);
      expect(runs).toEqual([
        "node scripts/release/package-bundle.mjs restore",
        "node scripts/release/package-bundle.mjs verify-evidence",
        "node scripts/release/registry-publication.mjs publish",
      ]);
      expect(job.env.RELEASE_SHA).toBe("${{ github.sha }}");
      expect(job.env.RELEASE_TAG).toBe("${{ github.ref_name }}");
    },
  );

  it("keeps finalization dependent on both platforms and both verified publications", () => {
    const job = release.jobs["publish-github-release"];
    expect(job.needs).toEqual([
      "release",
      "release-linux-server",
      "publish-npm",
      "publish-github-packages",
    ]);
    expect(job.if).toBeUndefined();
    const verified = job.steps.filter(
      (step: Step) => step.run === "node scripts/release/registry-publication.mjs verify",
    );
    expect(verified.map((step: Step) => step.env?.RELEASE_TARGET)).toEqual(["npm", "github"]);
    expect(job.steps.at(-1)?.run).toContain("--draft=false");
    expect(verified[0].env?.RELEASE_DIST_TAG).toBe("latest");
    for (const step of job.steps) expect(step["continue-on-error"]).toBeUndefined();
  });

  it("prepares what each release step needs before that step runs", () => {
    const steps = release.jobs.release.steps;
    const at = (pattern: RegExp, from = 0) => {
      const index = steps.findIndex((step, i) => i >= from && pattern.test(step.run || ""));
      expect(index, String(pattern)).toBeGreaterThanOrEqual(0);
      return index;
    };
    const tests = at(/^\s*npm test/m);
    expect(at(/node_modules\/electron\/install\.js/)).toBeLessThan(tests);
    // The installed-package check needs the browser application that the build leaves in dist/.
    expect(at(/release-smoke-install\.mjs/)).toBeGreaterThan(at(/^\s*npm run build\s*$/m));
    const packaging = steps[at(/run_electron_builder\.mjs --mac/)].run || "";
    const runtime = packaging.indexOf("npm run numbat:build");
    expect(runtime).toBeGreaterThanOrEqual(0);
    expect(runtime).toBeLessThan(packaging.indexOf("run_electron_builder.mjs --mac"));
  });

  it("recovers from maintained workflow code and never rebuilds historical packages", () => {
    const job = recovery.jobs.recover;
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
    expect(job.steps[0].with?.ref).toBe("${{ github.sha }}");
    expect(job.env.RELEASE_SHA).toBe("${{ inputs.source_sha }}");
    expect(commands(job)).not.toMatch(
      /npm (ci|pack|publish)|npm run build|--allow-missing|package-bundle.mjs prepare/,
    );
    expect(commands(job)).toContain("package-bundle.mjs verify-evidence");
    expect(commands(job)).toContain("RELEASE_DIST_TAG=recovery-");
    const verified = job.steps.filter(
      (step: Step) => step.run === "node scripts/release/registry-publication.mjs verify",
    );
    expect(verified.map((step: Step) => step.env?.RELEASE_TARGET)).toEqual(["npm", "github"]);
    expect(job.steps.at(-1)?.run).toContain("--draft=false");
    for (const step of job.steps) expect(step["continue-on-error"]).toBeUndefined();
  });

  it("runs publication regressions in CI and the release hardening gate", () => {
    expect(commands(read("ci.yml").jobs["registry-publication-tests"])).toContain(
      "node --test scripts/release/*.test.mjs",
    );
    expect(commands(release.jobs["hardening-release-gate"])).toContain(
      "node --test scripts/release/*.test.mjs",
    );
  });
});
