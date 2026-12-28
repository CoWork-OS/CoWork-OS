import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PermissionRule } from "../../../shared/types";
import { AgentDaemon } from "../daemon";

/** Real permission code with an in-memory rule table. */
let root: string;
let rules: PermissionRule[];
let daemon: Any;

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-several-files-")));
  rules = [];
  const permissions = { read: true, write: true, delete: true, network: true, shell: true };
  const workspace = { id: "home", name: "Home", path: root, permissions, createdAt: 0 };
  const task = {
    id: "t1",
    source: "manual",
    status: "executing",
    workspaceId: "home",
    agentConfig: { accessProfileId: "full_access" },
  };
  daemon = Object.assign(Object.create(AgentDaemon.prototype), {
    taskRepo: { findById: () => task },
    workspaceRepo: { findById: () => workspace },
    workspacePermissionRuleRepo: { listByWorkspaceId: () => rules },
    warnedUntrustedManifestWorkspaces: new Set(),
    getExecutorForTask: () => null,
    logEvent: vi.fn(),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const decide = async (...files: string[]) => {
  const paths = files.map((file) => path.join(root, file));
  const { evaluation } = await daemon.evaluatePermissionRequest("t1", "workspace_write", {
    tool: "edit_file",
    path: paths[0],
    rulePaths: paths,
    params: { path: paths[0], paths },
    askInFullAccess: true,
  });
  return evaluation.decision;
};

describe("one action on several files", () => {
  it.each(["deny", "ask"] as const)("keeps a rule that says %s for any of them", async (effect) => {
    expect(await decide("a.ts", "infra/main.tf")).toBe("allow");
    rules = [
      {
        id: "r1",
        source: "workspace_db",
        effect,
        scope: { kind: "path", path: path.join(root, "infra") },
      } as PermissionRule,
    ];
    expect(await decide("a.ts")).toBe("allow");
    expect(await decide("a.ts", "infra/main.tf", "b.ts")).toBe(effect);
    expect(await decide("infra/main.tf", "a.ts")).toBe(effect);
  });
});
