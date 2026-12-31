import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  lockStatement,
  verifyCandidate,
} from "../../resources/plugin-packs/proof-lab/skills/proof-lab/scripts/proof.mjs";
import { useQaTemp } from "../../scripts/qa/qa-temp.mjs";

useQaTemp();

const execute = promisify(execFile);
const runner = fileURLToPath(
  new URL(
    "../../resources/plugin-packs/proof-lab/skills/proof-lab/scripts/proof.mjs",
    import.meta.url,
  ),
);

const claim = "def Claim : Prop := ∀ n : Nat, n + 0 = n\n";
const candidate = "import Statement\ntheorem proofLabResult : Claim := Nat.add_zero\n";
const plans = {
  lemmas: [
    { id: "root", title: "Main theorem", dependsOn: ["identity"] },
    { id: "identity", title: "Natural number identity", claim },
  ],
};
const kernelLog = ["Lean paranoid", "lean4lean", "nanoda", "con-leche", "con-ron", "Lean default"]
  .map((name) => `${name} kernel accepts the solution\n`)
  .join("");
const live = process.env.COWORK_PROOF_LIVE === "1";

async function setup(t) {
  const temp = await realpath(await mkdtemp(join(tmpdir(), "proof-lab-campaign-")));
  t.after(() => rm(temp, { recursive: true, force: true }));
  await writeFile(join(temp, "Statement.lean"), claim);
  await writeFile(join(temp, "candidate.lean"), candidate);
  await writeFile(join(temp, "plan.json"), JSON.stringify(plans));
  return temp;
}

async function cli(...args) {
  const { stdout } = await execute(process.execPath, [runner, ...args]);
  return JSON.parse(stdout);
}

function campaign(directory, ...args) {
  return cli("campaign", directory, ...args);
}

async function start(root) {
  await campaign(root, "plan", "plan.json");
  await campaign(root, "scaffold");
  await campaign(root, "start");
  const child = join(root, "lemmas", "identity");
  await writeFile(join(child, "candidate.lean"), candidate);
  return child;
}

async function fixtureReceipt(root, mode = "prove") {
  const { statementSha256 } = await lockStatement(root);
  const receipt = await verifyCandidate(
    root,
    mode,
    "candidate.lean",
    statementSha256,
    120,
    live ? undefined : async () => ({ status: "accepted", diagnostics: kernelLog }),
  );
  assert.equal(receipt.status, "accepted");
  return relative(root, resolve(receipt.receiptPath));
}

test("campaign resumes, records overlapping updates, and schedules by dependency", async (t) => {
  const root = await setup(t);
  const child = await start(root);
  const initial = await campaign(root, "status");
  assert.deepEqual(
    initial.lemmas.map(({ status }) => status),
    ["waiting", "ready"],
  );
  await Promise.all([
    campaign(root, "attempt", "identity", "partial", "Reduce to addition"),
    campaign(root, "attempt", "identity", "stalled", "Try direct recursion"),
  ]);
  assert.equal((await campaign(root, "pause")).phase, "paused");
  assert.equal((await campaign(root, "resume")).phase, "running");
  const receipt = await fixtureReceipt(child);
  const status = await campaign(root, "accept", "identity", receipt);
  assert.deepEqual(
    status.lemmas.map(({ status }) => status),
    ["ready", "proved"],
  );
  assert.equal(status.attempts.length, 2);
});

test("campaign rejects cycles and refuses to publish a modified verification snapshot", async (t) => {
  const root = await setup(t);
  await writeFile(
    join(root, "cyclic.json"),
    JSON.stringify({
      lemmas: [{ id: "root", title: "Cycle", dependsOn: ["root"] }],
    }),
  );
  await assert.rejects(() => campaign(root, "plan", "cyclic.json"), /Cyclic lemma dependency/);
  const file = await fixtureReceipt(root);
  const result = await cli("export", root, file, join(root, "exported"));
  assert.equal(result.verdict, "proved");
  assert.match(await readFile(join(root, "exported", "SHA256SUMS"), "utf8"), /Solution\.lean/);
  await writeFile(join(root, file, "../Solution.lean"), "changed");
  await assert.rejects(() => cli("export", root, file, join(root, "invalid")), /Snapshot changed/);
});

test("export and campaign acceptance reject a proof relabeled as a disproof", async (t) => {
  const root = await setup(t);
  await start(root);
  const file = await fixtureReceipt(root);
  const path = join(root, file);
  const receipt = JSON.parse(await readFile(path, "utf8"));
  receipt.mode = "disprove";
  receipt.verdict = "disproved";
  await writeFile(path, JSON.stringify(receipt));
  await assert.rejects(() => cli("export", root, file, join(root, "bad")), /Challenge\.lean/);
  await assert.rejects(() => campaign(root, "accept", "root", file), /Challenge\.lean/);
  assert.equal((await campaign(root, "status")).phase, "running");
});

test("a matching disproof still closes the root and exports", async (t) => {
  const root = await setup(t);
  await start(root);
  await writeFile(join(root, "Statement.lean"), "def Claim : Prop := False\n");
  await writeFile(
    join(root, "candidate.lean"),
    "import Statement\ntheorem proofLabResult : ¬ Claim := fun h => h\n",
  );
  const file = await fixtureReceipt(root, "disprove");
  const status = await campaign(root, "accept", "root", file);
  assert.equal(status.receipts.root.verdict, "disproved");
  assert.equal(status.phase, "finished");
  const result = await cli("export", root, file, join(root, "disproof"));
  assert.equal(result.verdict, "disproved");
});

test("a revised claim cannot reuse an old statement, check or receipt", async (t) => {
  const root = await setup(t);
  const child = await start(root);
  const file = await fixtureReceipt(child);
  const receipt = JSON.parse(await readFile(join(child, file), "utf8"));
  const revised = structuredClone(plans);
  revised.lemmas[1].claim = "def Claim : Prop := False";
  await writeFile(join(root, "plan.json"), JSON.stringify(revised));
  await campaign(root, "plan", "plan.json");
  await assert.rejects(() => campaign(root, "scaffold"), /planned claim/);
  assert.equal(await readFile(join(child, "Statement.lean"), "utf8"), claim);
  await assert.rejects(
    () => campaign(root, "verify", "identity", "prove", "candidate.lean", receipt.statementSha256),
    /planned claim/,
  );
  await assert.rejects(() => campaign(root, "accept", "identity", file), /planned claim/);
  const status = await campaign(root, "status");
  assert.deepEqual(
    status.lemmas.map(({ status }) => status),
    ["waiting", "ready"],
  );
  assert.deepEqual(status.checks, {});
});

test("case evidence requires the same reviewed draft and preserves escaped local status", async (t) => {
  const root = await setup(t);
  await writeFile(join(root, "article.md"), "A proof of the proposition.");
  const state = await campaign(root, "draft", "first", "research", "article.md");
  assert.equal(state.reviews.first.source, undefined);
  const sha = state.reviews.first.sha256;
  await assert.rejects(
    () => campaign(root, "review", "first", "approved", "0".repeat(64), "test"),
    /current draft/,
  );
  await campaign(root, "review", "first", "approved", sha, "<script>alert(1)</script>");
  await campaign(root, "dashboard", join(root, "status.html"));
  assert.match(await readFile(join(root, "status.html"), "utf8"), /&lt;script&gt;/);
});

test("live dashboard binds to loopback and reads the saved campaign", async (t) => {
  const root = await setup(t);
  await start(root);
  const child = spawn(process.execPath, [runner, "campaign", root, "serve"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  t.after(() => child.kill());
  const firstOutput = Promise.race([
    once(child.stdout, "data"),
    once(child, "exit").then(([code]) => {
      throw new Error(`Dashboard exited ${code}`);
    }),
  ]);
  const [data] = await firstOutput;
  const url = data.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
  assert.ok(url);
  const response = await fetch(url);
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Natural number identity/);
});

test(
  "Linux verifies a multi-module campaign, exports it and renders its approved paper",
  { skip: !live },
  async (t) => {
    const root = await setup(t);
    const child = await start(root);
    const childLock = await lockStatement(child);
    const checked = await campaign(
      root,
      "verify",
      "identity",
      "prove",
      "candidate.lean",
      childLock.statementSha256,
    );
    assert.equal(checked.verdict, "proved");
    await mkdir(join(root, "ProofSupport"));
    await writeFile(
      join(root, "ProofSupport", "Identity.lean"),
      "theorem checked_identity (n : Nat) : n + 0 = n := Nat.add_zero n\n",
    );
    await writeFile(join(root, "modules.json"), JSON.stringify(["ProofSupport/Identity.lean"]));
    await writeFile(
      join(root, "candidate.lean"),
      "import Statement\nimport ProofSupport.Identity\ntheorem proofLabResult : Claim := checked_identity\n",
    );
    const lock = await lockStatement(root);
    const rootCheck = await campaign(
      root,
      "verify",
      "root",
      "prove",
      "candidate.lean",
      lock.statementSha256,
      "120",
      "modules.json",
    );
    assert.equal(rootCheck.verdict, "proved");
    assert.equal(rootCheck.campaignPhase, "finished");
    const receipt = relative(root, resolve(rootCheck.receiptPath));
    const destination = join(root, "proof-package");
    await cli("export", root, receipt, destination);
    await execute("sha256sum", ["-c", "SHA256SUMS"], { cwd: destination });
    await execute("lake", ["comparator", "--paranoid", "--config=comparator.json"], {
      cwd: destination,
    });

    await writeFile(
      join(root, "paper.tex"),
      "\\documentclass{article}\n\\begin{document}Addition by zero.\\end{document}\n",
    );
    const state = await campaign(root, "draft", "paper", "paper", "paper.tex");
    await campaign(
      root,
      "review",
      "paper",
      "approved",
      state.reviews.paper.sha256,
      "Matches the checked claim",
    );
    await campaign(root, "render-paper", "paper", join(root, "paper.pdf"));
    assert.match((await readFile(join(root, "paper.pdf"))).subarray(0, 8).toString(), /^%PDF/);
  },
);

test(
  "Linux exposes Lean goals and runs experiments without mounting the host home",
  { skip: !live },
  async (t) => {
    const root = await setup(t);
    await writeFile(
      join(root, "draft.lean"),
      "example (n : Nat) : n + 0 = n := by\n  exact Nat.add_zero n\n",
    );
    const result = await cli("inspect", root, "draft.lean", "core", "2:3", "2:12");
    assert.match(result.positions[0].goal.goals[0], /n \+ 0 = n/);
    assert.match(result.positions[1].hover.contents.value, /Nat.add_zero/);
    await writeFile(
      join(root, "experiment.py"),
      "from pathlib import Path\nprint(Path('/home').exists(), sum(range(4)))\n",
    );
    const experiment = await cli("experiment", root, "experiment.py");
    assert.equal(experiment.stdout.trim(), "False 6");
  },
);
