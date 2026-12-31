import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
const trueStatement = "def Claim : Prop := ∀ n : Nat, n + 0 = n\n";
const falseStatement = "def Claim : Prop := ∀ n : Nat, n + 1 = n\n";
const proof = "import Statement\ntheorem proofLabResult : Claim := Nat.add_zero\n";
const disproof = [
  "import Statement",
  "theorem proofLabResult : ¬ Claim := by",
  "  intro h",
  "  exact Nat.noConfusion (h 0)",
  "",
].join("\n");

async function createCase(t, statement = trueStatement, candidate = proof) {
  const root = await mkdtemp(join(tmpdir(), "cowork-proof-test-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const caseDir = join(root, "case");
  await mkdir(caseDir);
  await writeFile(join(caseDir, "Statement.lean"), statement);
  await writeFile(join(caseDir, "candidate.lean"), candidate);
  return caseDir;
}

test("a case can only be locked once", async (t) => {
  const caseDir = await createCase(t);
  await lockStatement(caseDir);
  await assert.rejects(() => lockStatement(caseDir), { code: "EEXIST" });
});

test("verification refuses a changed statement before calling Lean", async (t) => {
  const caseDir = await createCase(t);
  const { statementSha256 } = await lockStatement(caseDir);
  await writeFile(join(caseDir, "Statement.lean"), falseStatement);
  const comparator = () => assert.fail("Verifier ran against a changed statement");
  await assert.rejects(
    () => verifyCandidate(caseDir, "prove", "candidate.lean", statementSha256, 10, comparator),
    /differs from the approved lock/,
  );
});

test("verification refuses a candidate outside the case", async (t) => {
  const caseDir = await createCase(t);
  const { statementSha256 } = await lockStatement(caseDir);
  await writeFile(join(dirname(caseDir), "outside.lean"), proof);
  await symlink("../outside.lean", join(caseDir, "escape.lean"));
  await assert.rejects(
    () => verifyCandidate(caseDir, "prove", "escape.lean", statementSha256),
    /must be inside the case/,
  );
});

test("the Mathlib profile preserves pinned dependencies in the check and receipt", async (t) => {
  const caseDir = await createCase(t);
  const { statementSha256 } = await lockStatement(caseDir, "mathlib");
  const comparator = async (directory, _timeout, profile) => {
    assert.equal(profile, "mathlib");
    const manifest = JSON.parse(await readFile(join(directory, "lake-manifest.json"), "utf8"));
    assert.equal(
      manifest.packages.find(({ name }) => name === "mathlib").rev,
      "56a005855ea17e0b0958f73ec801ae140b0a1679",
    );
    assert.ok(manifest.packages.every(({ rev }) => /^[0-9a-f]{40}$/.test(rev)));
    return { status: "accepted", diagnostics: "fixture accepted" };
  };
  const result = await verifyCandidate(
    caseDir,
    "prove",
    "candidate.lean",
    statementSha256,
    10,
    comparator,
  );
  assert.equal(result.mathlibRevision, "56a005855ea17e0b0958f73ec801ae140b0a1679");
  assert.match(result.dependencyManifestSha256, /^[0-9a-f]{64}$/);
});

test("disproof binds the negation to the same locked claim and preserves the replay files", async (t) => {
  const caseDir = await createCase(t, falseStatement, disproof);
  const { statementSha256 } = await lockStatement(caseDir);
  const comparator = async (directory) => {
    assert.match(await readFile(join(directory, "Challenge.lean"), "utf8"), /: ¬ Claim :=/);
    assert.equal(await readFile(join(directory, "Statement.lean"), "utf8"), falseStatement);
    return { status: "accepted", version: "fixture Lake", diagnostics: "fixture accepted" };
  };
  const result = await verifyCandidate(
    caseDir,
    "disprove",
    "candidate.lean",
    statementSha256,
    10,
    comparator,
  );
  assert.equal(result.verdict, "disproved");
  const receiptPath = resolve(result.receiptPath);
  const receipt = JSON.parse(await readFile(receiptPath, "utf8"));
  assert.equal(receipt.statementSha256, statementSha256);
  assert.ok(receipt.command.includes("--paranoid"));
  const config = JSON.parse(await readFile(join(dirname(receiptPath), "comparator.json"), "utf8"));
  assert.deepEqual(config.permitted_axioms, ["propext", "Classical.choice", "Quot.sound"]);
  assert.equal(await readFile(join(dirname(receiptPath), "Solution.lean"), "utf8"), disproof);
});

test("failed and unavailable checks remain unresolved", async (t) => {
  const caseDir = await createCase(t);
  const { statementSha256 } = await lockStatement(caseDir);
  const outputs = await Promise.all(
    ["failed", "unavailable"].map((status) =>
      verifyCandidate(caseDir, "prove", "candidate.lean", statementSha256, 10, async () => ({
        status,
        diagnostics: "fixture diagnostic",
      })),
    ),
  );
  assert.deepEqual(
    outputs.map((result) => result.verdict),
    ["unresolved", "unresolved"],
  );
  assert.notEqual(outputs[0].receiptPath, outputs[1].receiptPath);
});

test("the public CLI creates locks and records unavailable checks without the required Lake", async (t) => {
  const caseDir = await createCase(t);
  const locked = await execute(process.execPath, [runner, "lock", caseDir]);
  const { statementSha256 } = JSON.parse(locked.stdout);
  await assert.rejects(
    () =>
      execute(
        process.execPath,
        [runner, "verify", caseDir, "prove", "candidate.lean", statementSha256],
        { env: { ...process.env, PATH: caseDir } },
      ),
    (error) => error.code === 2 && JSON.parse(error.stdout).verdict === "unresolved",
  );
});

test(
  "Lake builds the generated proof and disproof projects",
  { skip: !process.env.COWORK_PROOF_FIXTURE_LAKE },
  async (t) => {
    for (const [statement, candidate, mode] of [
      [trueStatement, proof, "prove"],
      [falseStatement, disproof, "disprove"],
    ]) {
      const caseDir = await createCase(t, statement, candidate);
      const { statementSha256 } = await lockStatement(caseDir);
      const snapshot = await verifyCandidate(
        caseDir,
        mode,
        "candidate.lean",
        statementSha256,
        10,
        async () => ({
          status: "unavailable",
          diagnostics: "fixture snapshot",
        }),
      );
      await execute(process.env.COWORK_PROOF_FIXTURE_LAKE, ["build", "Challenge", "Solution"], {
        cwd: dirname(resolve(snapshot.receiptPath)),
        timeout: 30_000,
      });
    }
  },
);

test(
  "live Comparator checks a proof and a disproof and rejects an admission and a changed target",
  {
    skip: process.env.COWORK_PROOF_LIVE !== "1",
  },
  async (t) => {
    const controls = [
      { statement: trueStatement, candidate: proof, mode: "prove", verdict: "proved" },
      { statement: falseStatement, candidate: disproof, mode: "disprove", verdict: "disproved" },
      {
        statement: falseStatement,
        candidate: "import Statement\ntheorem proofLabResult : Claim := by sorry\n",
        mode: "prove",
        verdict: "unresolved",
      },
      {
        statement: falseStatement,
        candidate: "import Statement\ntheorem proofLabResult : True := trivial\n",
        mode: "prove",
        verdict: "unresolved",
      },
    ];
    for (const { statement, candidate, mode, verdict } of controls) {
      const caseDir = await createCase(t, statement, candidate);
      const { statementSha256 } = await lockStatement(caseDir);
      const result = await verifyCandidate(caseDir, mode, "candidate.lean", statementSha256);
      assert.equal(result.verdict, verdict, result.receiptPath);
      assert.equal(
        result.status,
        verdict === "unresolved" ? "failed" : "accepted",
        result.receiptPath,
      );
      if (result.status === "accepted") {
        assert.deepEqual(new Set(result.kernels), new Set([
          "leanchecker-paranoid", "lean4lean", "nanoda", "con-leche", "con-ron", "lean-default",
        ]));
      }
    }
  },
);
