import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PermissionMode, PermissionRule, Workspace } from "../../../../shared/types";
import { PermissionEngine } from "../PermissionEngine";

const workspacePath = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-game-brief-"));

afterAll(() => {
  fs.rmSync(workspacePath, { recursive: true, force: true });
});

const workspace: Workspace = {
  id: "workspace-1",
  name: "Workspace",
  path: workspacePath,
  permissions: { read: true, write: true, delete: true, network: true, shell: true },
  createdAt: Date.now(),
};

const BRIEF = path.join(workspacePath, ".cowork", "GAME.md");
const ONCE_ONLY = ["deny_once", "allow_once"];
const allowWrites: PermissionRule[] = [
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "write_file" } },
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "edit_file" } },
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "delete_file" } },
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "rename_file" } },
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "copy_file" } },
  { source: "session", effect: "allow", scope: { kind: "tool", toolName: "create_directory" } },
];

function evaluate(input: Partial<Parameters<typeof PermissionEngine.evaluate>[0]> = {}) {
  return PermissionEngine.evaluate({
    workspace,
    toolName: "write_file",
    mode: "default",
    rules: allowWrites,
    ...input,
  });
}

const calls = {
  write_file: { approvalType: "workspace_write", toolInput: { path: BRIEF, content: "# Game" } },
  edit_file: {
    approvalType: "workspace_write",
    toolInput: { file_path: BRIEF, old_string: "a", new_string: "b" },
  },
  delete_file: { approvalType: "delete_file", toolInput: { path: BRIEF } },
} as const;

describe("PermissionEngine game brief approval", () => {
  it.each(Object.keys(calls) as Array<keyof typeof calls>)(
    "asks before %s of .cowork/GAME.md under an allow rule",
    (toolName) => {
      const result = evaluate({ toolName, ...(calls[toolName] as Any) });
      expect(result.decision).toBe("ask");
      expect(result.matchedRule).toBeUndefined();
      expect(result.reason.summary).toBe(
        "Changing the game brief (.cowork/GAME.md) needs the user's approval each time: it steers later game tasks and is often shared through git.",
      );
      expect(result.reason.metadata).toEqual(
        expect.objectContaining({ policyReason: "game_brief_write" }),
      );
      expect(result.suggestions.map((entry) => entry.action)).toEqual(ONCE_ONLY);
    },
  );

  it.each<PermissionMode>(["accept_edits", "dont_ask", "bypass_permissions"])(
    "still asks in %s mode",
    (mode) => {
      expect(evaluate({ mode, ...(calls.write_file as Any) }).decision).toBe("ask");
    },
  );

  it("matches the file name case-insensitively and through a relative path", () => {
    expect(
      evaluate({
        approvalType: "workspace_write",
        toolInput: { path: ".cowork/game.md", content: "x" },
      }).decision,
    ).toBe("ask");
  });

  it.each([".cowork/notes.md", "GAME.md", ".cowork/projects/x/GAME.md", ".cowork/GAME.md.bak"])(
    "leaves %s alone",
    (relativePath) => {
      const result = evaluate({
        approvalType: "workspace_write",
        toolInput: { path: path.join(workspacePath, relativePath), content: "x" },
      });
      expect(result.decision).toBe("allow");
    },
  );

  it("leaves reads of the brief alone", () => {
    expect(evaluate({ toolName: "read_file", toolInput: { path: BRIEF } }).decision).toBe("allow");
  });

  it("keeps deny rules and Plan mode as denials", () => {
    const rules: PermissionRule[] = [
      { source: "workspace_db", effect: "deny", scope: { kind: "tool", toolName: "write_file" } },
    ];
    expect(evaluate({ ...(calls.write_file as Any), rules }).decision).toBe("deny");
    expect(evaluate({ ...(calls.write_file as Any), mode: "plan", rules: [] }).decision).toBe(
      "deny",
    );
  });

  it("denies under a profile that never asks, naming the fix", () => {
    const result = evaluate({
      ...(calls.write_file as Any),
      mode: "bypass_permissions",
      workspace: {
        ...workspace,
        permissions: {
          ...workspace.permissions,
          accessProfileId: "full_access",
          accessSandboxMode: "danger-full-access",
          accessApprovalPolicy: "never",
          accessNetworkMode: "enabled",
        },
      },
    });
    expect(result.decision).toBe("deny");
    expect(result.reason.summary).toContain("game brief");
    expect(result.reason.summary).toContain("Switch to an on-request profile");
    expect(result.reason.metadata).toEqual(
      expect.objectContaining({ policyReason: "game_brief_write" }),
    );
    expect(result.suggestions).toEqual([]);
  });

  // Renaming a whole folder to or from `.cowork` swaps the brief without naming GAME.md
  // (rename_file moves directories), so the workspace-root `.cowork` folder itself is gated.
  it.each([
    ["rename_file", { oldPath: "staging", newPath: ".cowork" }],
    ["rename_file", { oldPath: ".cowork", newPath: "old-cowork" }],
    ["rename_file", { oldPath: "staging", newPath: ".COWORK" }],
    ["delete_file", { path: ".cowork" }],
    ["copy_file", { sourcePath: "staging", destPath: ".cowork" }],
  ] as const)("asks before %s %j that swaps the folder holding GAME.md", (toolName, input) => {
    const result = evaluate({
      toolName,
      approvalType: toolName === "delete_file" ? "delete_file" : "workspace_write",
      toolInput: input,
    } as Any);
    expect(result.decision).toBe("ask");
    expect(result.reason.metadata).toEqual(
      expect.objectContaining({ policyReason: "game_brief_write" }),
    );
  });

  it("leaves creating the .cowork folder and renames inside it alone", () => {
    expect(
      evaluate({
        toolName: "create_directory",
        approvalType: "workspace_write",
        toolInput: { path: ".cowork" },
      } as Any).decision,
    ).toBe("allow");
    expect(
      evaluate({
        toolName: "rename_file",
        approvalType: "workspace_write",
        toolInput: { oldPath: ".cowork/a.md", newPath: ".cowork/b.md" },
      } as Any).decision,
    ).toBe("allow");
    expect(
      evaluate({
        toolName: "rename_file",
        approvalType: "workspace_write",
        toolInput: { oldPath: "src/.cowork", newPath: "src/cowork-old" },
      } as Any).decision,
    ).toBe("allow");
  });

  it("keeps skill storage wording for skill writes", () => {
    const result = evaluate({
      approvalType: "workspace_write",
      toolInput: { path: path.join(workspacePath, "skills", "planted.json"), content: "{}" },
    });
    expect(result.decision).toBe("ask");
    expect(result.reason.metadata).toEqual(
      expect.objectContaining({ policyReason: "skill_storage_write" }),
    );
  });
});
