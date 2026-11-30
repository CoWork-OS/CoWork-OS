import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSecurityFindings, setSecurityFindingTriage } from "../security-findings-store";

const record = (fingerprint: string, verdict = "confirmed") => ({
  fingerprint,
  verdict,
  title: `Finding ${fingerprint}`,
  attack_class: "injection",
  origin: "hunted",
  location: { path: "src/a.ts", line: 3 },
  severity: { likelihood: "high", impact: "high", overall: "high" },
});

let root: string;
let workspace: string;
let auditDir: string;
let findingsPath: string;
let storeDir: string;
const deps = () => ({ listWorkspacePaths: async () => [workspace], storeDir });
const stored = () =>
  JSON.parse(readFileSync(path.join(storeDir, "triage.json"), "utf8")).files as Record<
    string,
    { decisions: Record<string, { status: string }> }
  >;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "findings-store-"));
  workspace = path.join(root, "ws");
  auditDir = path.join(workspace, "artifacts", "skills", "t1", "security-audit");
  mkdirSync(auditDir, { recursive: true });
  findingsPath = path.join(auditDir, "findings.json");
  storeDir = path.join(root, "userData", "security-findings");
  writeFileSync(
    findingsPath,
    JSON.stringify({ version: 1, findings: [record("a/one"), record("a/two", "rejected")] }),
  );
  writeFileSync(
    path.join(auditDir, "run.json"),
    JSON.stringify({ status: "complete", depth: "quick" }),
  );
  writeFileSync(path.join(auditDir, "REPORT.md"), "# Report");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("loadSecurityFindings", () => {
  it("reads the findings, run and report beside them", async () => {
    const result = await loadSecurityFindings(deps(), {
      filePath: findingsPath,
      workspacePath: workspace,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.relativePath).toBe("artifacts/skills/t1/security-audit/findings.json");
    expect(result.data.findings.map((finding) => finding.fingerprint)).toEqual(["a/one", "a/two"]);
    expect(result.data.run).toMatchObject({ status: "complete", depth: "quick" });
    expect(result.data.hasReport).toBe(true);
    expect(result.data.triage).toEqual({ version: 1, decisions: {} });
  });

  it("accepts a path relative to the workspace", async () => {
    const result = await loadSecurityFindings(deps(), {
      filePath: "artifacts/skills/t1/security-audit/findings.json",
      workspacePath: workspace,
    });
    expect(result.success).toBe(true);
  });

  it("refuses folders that aren't workspaces, and files outside or of the wrong kind", async () => {
    const outside = path.join(root, "outside", "security-audit");
    mkdirSync(outside, { recursive: true });
    writeFileSync(path.join(outside, "findings.json"), JSON.stringify({ findings: [] }));
    writeFileSync(path.join(workspace, "findings.json"), JSON.stringify({ findings: [] }));
    const refused = async (filePath: string, workspacePath = workspace) =>
      (await loadSecurityFindings(deps(), { filePath, workspacePath })).success === false;
    expect(await refused(findingsPath, path.join(root, "outside"))).toBe(true);
    expect(await refused(path.join(outside, "findings.json"))).toBe(true);
    expect(await refused("../outside/security-audit/findings.json")).toBe(true);
    expect(await refused(path.join(workspace, "findings.json"))).toBe(true);
    // A link inside the workspace that points outside it.
    const linkDir = path.join(workspace, "linked");
    symlinkSync(path.dirname(path.join(outside, "findings.json")), linkDir);
    expect(await refused(path.join(linkDir, "findings.json"))).toBe(true);
  });

  it("refuses findings inside protected folders", async () => {
    const gitAudit = path.join(workspace, ".git", "security-audit");
    mkdirSync(gitAudit, { recursive: true });
    writeFileSync(path.join(gitAudit, "findings.json"), JSON.stringify({ findings: [] }));
    const result = await loadSecurityFindings(deps(), {
      filePath: path.join(gitAudit, "findings.json"),
      workspacePath: workspace,
    });
    expect(result).toEqual({ success: false, error: "This folder is protected." });
  });

  it("says when the file isn't valid", async () => {
    writeFileSync(findingsPath, "{ not json");
    expect(
      await loadSecurityFindings(deps(), { filePath: findingsPath, workspacePath: workspace }),
    ).toEqual({ success: false, error: "The findings file isn't valid JSON." });
  });

  it("doesn't read a findings file through a link at its name", async () => {
    const real = path.join(root, "real-findings.json");
    writeFileSync(real, JSON.stringify({ findings: [] }));
    rmSync(findingsPath);
    symlinkSync(real, findingsPath);
    // The link resolves outside the workspace, so it is refused before any read.
    expect(
      (await loadSecurityFindings(deps(), { filePath: findingsPath, workspacePath: workspace }))
        .success,
    ).toBe(false);
  });
});

describe("setSecurityFindingTriage", () => {
  const set = (fingerprint: string, status: string) =>
    setSecurityFindingTriage(deps(), {
      filePath: findingsPath,
      workspacePath: workspace,
      fingerprint,
      status,
    });
  const realFindings = () => realpathSync(findingsPath);

  it("keeps the decision in the app's folder and copies it beside the findings", async () => {
    const result = await set("a/one", "accepted_risk");
    expect(result.success).toBe(true);
    expect(stored()[realFindings()].decisions["a/one"].status).toBe("accepted_risk");
    const copy = JSON.parse(readFileSync(path.join(auditDir, "triage.json"), "utf8"));
    expect(copy.decisions["a/one"].status).toBe("accepted_risk");
    const loaded = await loadSecurityFindings(deps(), {
      filePath: findingsPath,
      workspacePath: workspace,
    });
    expect(loaded.success && loaded.data.triage.decisions["a/one"]?.status).toBe("accepted_risk");
    expect((await set("a/one", "open")).success).toBe(true);
    expect(stored()[realFindings()]).toBeUndefined();
  });

  it("trusts its own record, not a triage.json an agent wrote", async () => {
    writeFileSync(
      path.join(auditDir, "triage.json"),
      JSON.stringify({ version: 1, decisions: { "a/one": { status: "false_positive" } } }),
    );
    const loaded = await loadSecurityFindings(deps(), {
      filePath: findingsPath,
      workspacePath: workspace,
    });
    expect(loaded.success && loaded.data.triage.decisions).toEqual({});
  });

  it("keeps both of two quick decisions", async () => {
    await Promise.all([set("a/one", "fixed"), set("a/two", "false_positive")]);
    expect(Object.keys(stored()[realFindings()].decisions).sort()).toEqual(["a/one", "a/two"]);
  });

  it("refuses unknown findings and decisions", async () => {
    expect(await set("a/missing", "fixed")).toEqual({
      success: false,
      error: "That finding isn't in this file.",
    });
    expect(await set("Bad Key", "fixed")).toEqual({ success: false, error: "Unknown finding." });
    expect(await set("a/one", "deleted")).toEqual({ success: false, error: "Unknown decision." });
  });

  it("never writes the copy through a linked triage.json", async () => {
    const target = path.join(root, "elsewhere.json");
    writeFileSync(target, "{}");
    symlinkSync(target, path.join(auditDir, "triage.json"));
    const result = await set("a/one", "fixed");
    // The decision is kept; only the copy is skipped.
    expect(result.success).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("{}");
    expect(stored()[realFindings()].decisions["a/one"].status).toBe("fixed");
  });
});
