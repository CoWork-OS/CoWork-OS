import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkProjectAccess,
  checkProjectAccessFromMarkdown,
  getProjectIdFromWorkspaceRelPath,
  getWorkspaceRelativePosixPath,
} from "../project-access";

let tmpDir: string;
let workspaceDir: string;
let outsideDir: string;

function writeProjectAccessFile(projectId: string, markdown: string): void {
  const projectDir = path.join(workspaceDir, ".cowork", "projects", projectId);
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, "ACCESS.md"), markdown, "utf8");
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-project-access-"));
  workspaceDir = path.join(tmpDir, "workspace");
  outsideDir = path.join(tmpDir, "outside");
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("getWorkspaceRelativePosixPath", () => {
  it("returns empty string for the workspace root itself", () => {
    expect(getWorkspaceRelativePosixPath(workspaceDir, workspaceDir)).toBe("");
  });

  it("returns POSIX relative paths for files inside the workspace", () => {
    const projectFile = path.join(workspaceDir, ".cowork", "projects", "alpha", "notes.md");
    const nonProjectFile = path.join(workspaceDir, "src", "index.ts");

    expect(getWorkspaceRelativePosixPath(workspaceDir, projectFile)).toBe(
      ".cowork/projects/alpha/notes.md",
    );
    expect(getWorkspaceRelativePosixPath(workspaceDir, nonProjectFile)).toBe("src/index.ts");
  });

  it("returns null for paths outside the workspace", () => {
    const outsideFile = path.join(outsideDir, "secret.md");
    const siblingDirFile = path.join(`${workspaceDir}-sibling`, "file.md");
    const traversalPath = path.join(workspaceDir, "..", "outside", "secret.md");

    expect(getWorkspaceRelativePosixPath(workspaceDir, outsideFile)).toBeNull();
    expect(getWorkspaceRelativePosixPath(workspaceDir, siblingDirFile)).toBeNull();
    expect(getWorkspaceRelativePosixPath(workspaceDir, traversalPath)).toBeNull();
  });

  it("allows workspace files whose names start with double dots", () => {
    const dotDotFile = path.join(workspaceDir, "..env");
    expect(getWorkspaceRelativePosixPath(workspaceDir, dotDotFile)).toBe("..env");
  });
});

describe("getProjectIdFromWorkspaceRelPath", () => {
  it("extracts the project id from paths under .cowork/projects/", () => {
    expect(getProjectIdFromWorkspaceRelPath(".cowork/projects/alpha")).toBe("alpha");
    expect(getProjectIdFromWorkspaceRelPath(".cowork/projects/alpha/docs/plan.md")).toBe("alpha");
  });

  it("returns null for workspace paths that are not inside a project", () => {
    expect(getProjectIdFromWorkspaceRelPath("")).toBeNull();
    expect(getProjectIdFromWorkspaceRelPath("src/index.ts")).toBeNull();
    expect(getProjectIdFromWorkspaceRelPath(".cowork/LORE.md")).toBeNull();
    expect(getProjectIdFromWorkspaceRelPath(".cowork/projects")).toBeNull();
    expect(getProjectIdFromWorkspaceRelPath(".cowork/projects/")).toBeNull();
    expect(getProjectIdFromWorkspaceRelPath(".cowork/projects//file.md")).toBeNull();
  });
});

describe("checkProjectAccessFromMarkdown", () => {
  it("allows a role on the allow list and blocks roles not on it", () => {
    const markdown = `
## Allow
- researcher
- reviewer
`;

    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "researcher" })).toEqual({
      allowed: true,
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "coder" })).toEqual({
      allowed: false,
      reason: "Not allowed by ACCESS.md",
    });
  });

  it("denies a role on the deny list and allows other roles when allow list is empty", () => {
    const markdown = `
## Deny
- intern
`;

    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "intern" })).toEqual({
      allowed: false,
      reason: "Denied by ACCESS.md",
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "researcher" })).toEqual({
      allowed: true,
    });
  });

  it("lets deny win when a role is on both allow and deny lists", () => {
    const markdown = `
## Allow
- researcher
- reviewer

## Deny
- researcher
`;

    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "researcher" })).toEqual({
      allowed: false,
      reason: "Denied by ACCESS.md",
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "reviewer" })).toEqual({
      allowed: true,
    });
  });

  it("supports 'all' in allow and deny lists with deny taking precedence", () => {
    const allowAllWithException = `
## Allow
- all

## Deny
- blocked-role
`;
    expect(
      checkProjectAccessFromMarkdown({ markdown: allowAllWithException, agentRoleId: "any-role" }),
    ).toEqual({ allowed: true });
    expect(
      checkProjectAccessFromMarkdown({
        markdown: allowAllWithException,
        agentRoleId: "blocked-role",
      }),
    ).toEqual({ allowed: false, reason: "Denied by ACCESS.md" });

    const denyAllOverAllow = `
## Allow
- researcher

## Deny
- ALL
`;
    expect(
      checkProjectAccessFromMarkdown({ markdown: denyAllOverAllow, agentRoleId: "researcher" }),
    ).toEqual({ allowed: false, reason: "Denied by ACCESS.md" });
  });

  it("supports the role: prefix, alternate headings, and ignores unrelated sections", () => {
    const markdown = [
      "## Allowed",
      "- role: researcher",
      "- Role:reviewer",
      "",
      "## Notes",
      "- unlisted-role",
      "",
      "## Denied",
      "- ROLE : blocked-bot",
    ].join("\r\n");

    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "researcher" })).toEqual({
      allowed: true,
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "reviewer" })).toEqual({
      allowed: true,
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "unlisted-role" })).toEqual({
      allowed: false,
      reason: "Not allowed by ACCESS.md",
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "blocked-bot" })).toEqual({
      allowed: false,
      reason: "Denied by ACCESS.md",
    });

    const roleAllMarkdown = `
## Deny
- role: all
`;
    expect(
      checkProjectAccessFromMarkdown({ markdown: roleAllMarkdown, agentRoleId: "researcher" }),
    ).toEqual({ allowed: false, reason: "Denied by ACCESS.md" });
  });

  it("allows tasks without an agent role even when ACCESS.md denies all", () => {
    const markdown = `
## Deny
- all
`;

    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: null })).toEqual({
      allowed: true,
    });
    expect(checkProjectAccessFromMarkdown({ markdown, agentRoleId: "" })).toEqual({
      allowed: true,
    });
  });

  it("allows any role when ACCESS.md has no allow or deny entries", () => {
    expect(checkProjectAccessFromMarkdown({ markdown: "", agentRoleId: "researcher" })).toEqual({
      allowed: true,
    });
    expect(
      checkProjectAccessFromMarkdown({
        markdown: "## Notes\n- just documentation",
        agentRoleId: "researcher",
      }),
    ).toEqual({ allowed: true });
  });
});

describe("checkProjectAccess", () => {
  it("allows access by default when the project has no ACCESS.md", async () => {
    fs.mkdirSync(path.join(workspaceDir, ".cowork", "projects", "open-project"), {
      recursive: true,
    });

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "open-project",
        agentRoleId: "researcher",
      }),
    ).resolves.toEqual({ allowed: true });

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "nonexistent-project",
        agentRoleId: "researcher",
      }),
    ).resolves.toEqual({ allowed: true });
  });

  it("enforces rules from the project ACCESS.md file and includes the file path on denial", async () => {
    writeProjectAccessFile(
      "secret-project",
      `
## Allow
- role: lead
- role: auditor

## Deny
- role: auditor
`,
    );

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "secret-project",
        agentRoleId: "lead",
      }),
    ).resolves.toEqual({ allowed: true });

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "secret-project",
        agentRoleId: "auditor",
      }),
    ).resolves.toEqual({
      allowed: false,
      reason: "Denied by ACCESS.md (.cowork/projects/secret-project/ACCESS.md)",
    });

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "secret-project",
        agentRoleId: "guest",
      }),
    ).resolves.toEqual({
      allowed: false,
      reason: "Not allowed by ACCESS.md (.cowork/projects/secret-project/ACCESS.md)",
    });

    await expect(
      checkProjectAccess({
        workspacePath: workspaceDir,
        projectId: "secret-project",
        agentRoleId: null,
      }),
    ).resolves.toEqual({ allowed: true });
  });
});
