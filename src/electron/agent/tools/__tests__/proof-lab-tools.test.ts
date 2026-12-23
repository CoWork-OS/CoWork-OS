import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Workspace } from "../../../../shared/types";
import { ApprovedProofLabCase, parseApprovedProofRequest } from "../proof-lab-tools";

const source = "def Claim : Prop := True\n";
const digest = createHash("sha256").update(source).digest("hex");
const approved = parseApprovedProofRequest(`/proof --approved . core ${digest}`)!;
const candidate = { mode: "prove", proof: "trivial" };
let tmp: string;
let workspace: Workspace;

const verifyCandidate = vi.fn(async (dir: string) => {
  expect(await readFile(join(dir, "candidate.lean"), "utf8")).toBe(
    "import Statement\n\ntheorem proofLabResult : Claim := trivial\n",
  );
  const checkDir = join(dir, "check-example");
  await mkdir(checkDir);
  await writeFile(join(checkDir, "comparator.log"), "six accepted");
  const receipt = {
    status: "accepted" as const,
    verdict: "proved" as const,
    statementSha256: digest,
    candidateSha256: "candidate",
    receiptPath: join(checkDir, "receipt.json"),
    kernels: [
      "leanchecker-paranoid",
      "lean-default",
      "lean4lean",
      "nanoda",
      "con-leche",
      "con-ron",
    ],
  };
  await writeFile(receipt.receiptPath, JSON.stringify(receipt));
  return receipt;
});

const runner = {
  readCaseFile: (dir: string, file: string) => readFile(join(dir, file)),
  lockStatement: vi.fn(async (dir: string, profile: string) => {
    await writeFile(
      join(dir, "statement.lock.json"),
      JSON.stringify({
        statementSha256: digest,
        leanVersion: "4.35.0",
        profile,
      }),
    );
  }),
  verifyCandidate,
};

beforeEach(async () => {
  verifyCandidate.mockClear();
  tmp = await realpath(await mkdtemp(join(tmpdir(), "proof-lab-tools-test-")));
  const path = join(tmp, "workspace");
  await mkdir(path);
  await writeFile(join(path, "Statement.lean"), source);
  workspace = {
    id: "proof-workspace",
    name: "Proof",
    path,
    permissions: { read: true, write: true, shell: false, network: false, delete: false },
  } as Workspace;
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

it("recognizes approval only when the digest and profile are in the leading command", () => {
  expect(parseApprovedProofRequest(`Document /proof --approved . core ${digest}`)).toBeUndefined();
  expect(
    parseApprovedProofRequest(`/proof --approved case/sub mathlib ${digest} Is it true?`),
  ).toMatchObject({ directory: "case/sub", profile: "mathlib", digest, question: "Is it true?" });
  expect(() => parseApprovedProofRequest(`/proof --approved ../other core ${digest}`)).toThrow(
    "workspace-relative",
  );
  expect(() => parseApprovedProofRequest("/proof --approved . core")).toThrow("STATEMENT_SHA256");
});

it("binds the case and preserves evidence even when shell and network are disabled", async () => {
  const proofCase = await ApprovedProofLabCase.fromApproval(approved, workspace, runner);
  const result = await proofCase.verify(workspace, candidate);
  expect(result).toMatchObject({ success: true, verdict: "proved", statementSha256: digest });
  expect(result.receiptPath).toMatch(/^check-[\w]+\/receipt\.json$/);
  expect(
    JSON.parse(await readFile(join(workspace.path, result.receiptPath), "utf8")),
  ).toMatchObject({ status: "accepted", statementSha256: digest });
  expect(await readFile(join(workspace.path, "Statement.lean"), "utf8")).toBe(source);
  expect(
    JSON.parse(await readFile(join(workspace.path, "statement.lock.json"), "utf8")),
  ).toMatchObject({ statementSha256: digest, profile: "core" });
});

it("preserves a prior lock that approved a different case profile", async () => {
  const proofCase = await ApprovedProofLabCase.fromApproval(approved, workspace, runner);
  const file = join(workspace.path, "statement.lock.json");
  const lock = JSON.stringify({
    statementSha256: digest,
    leanVersion: "4.35.0",
    profile: "mathlib",
  });
  await writeFile(file, lock);
  await expect(proofCase.verify(workspace, candidate)).rejects.toThrow(
    "different statement or profile",
  );
  expect(await readFile(file, "utf8")).toBe(lock);
  expect(verifyCandidate).not.toHaveBeenCalled();
});

it("refuses a changed statement before launching the verifier", async () => {
  const proofCase = await ApprovedProofLabCase.fromApproval(approved, workspace, runner);
  await writeFile(join(workspace.path, "Statement.lean"), "def Claim : Prop := False\n");
  await expect(proofCase.verify(workspace, candidate)).rejects.toThrow("statement changed");
  expect(verifyCandidate).not.toHaveBeenCalled();
});

it("refuses case directory symlinks outside the selected workspace", async () => {
  await mkdir(join(tmp, "target"));
  await symlink(join(tmp, "target"), join(workspace.path, "escape"), "dir");
  await expect(
    ApprovedProofLabCase.fromApproval({ ...approved, directory: "escape" }, workspace, runner),
  ).rejects.toThrow("inside the selected workspace");
});

it("refuses unapproved fields and does not publish on cancellation", async () => {
  const proofCase = await ApprovedProofLabCase.fromApproval(approved, workspace, runner);
  await expect(
    proofCase.verify(workspace, { ...candidate, directory: "../other" }),
  ).rejects.toThrow();
  await expect(proofCase.verify(workspace, { ...candidate, imports: ["Mathlib"] })).rejects.toThrow(
    "core profile",
  );
  const controller = new AbortController();
  controller.abort();
  await expect(proofCase.verify(workspace, candidate, controller.signal)).rejects.toThrow();
  expect(await readdir(workspace.path)).toEqual(["Statement.lean"]);
  expect(verifyCandidate).not.toHaveBeenCalled();
});
