import { describe, expect, it } from "vitest";
import { BUILTIN_ACCESS_PROFILES } from "../../../../shared/access-profiles";
import { CLAUDE_CODE_RUNTIME_CONFIG } from "../../../../shared/claude-code-runtime";
import type { Task, WorkspacePermissions } from "../../../../shared/types";
import type { AdminPolicies } from "../../../admin/policies";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../../../security/access-profile-resolver";
import { resolveClaudeCodeAccess, resolveClaudeCodeTaskAccess } from "../access";

const policy = {
  requireSandboxForShell: false,
  network: { defaultAction: "allow", allowedDomains: [], blockedDomains: [] },
} as unknown as AdminPolicies["runtime"];
const open = { read: true, write: true, delete: true, shell: true, network: true };

/** The permissions a real task with this profile gets. */
function permissionsFor(accessProfileId: string): WorkspacePermissions {
  const workspace = { id: "w", name: "w", path: "/w", createdAt: 0, permissions: open } as Any;
  const task = { id: "t", agentConfig: { accessProfileId } } as Any;
  return applyAccessProfileToWorkspace(
    workspace,
    resolveEffectiveAccessProfile({ task, workspace }),
  ).permissions;
}

const REVIEW = {
  source: "side_chat",
  branchFromTaskId: "s",
  agentConfig: {
    readOnlyExecution: true,
    externalRuntime: CLAUDE_CODE_RUNTIME_CONFIG,
    secondOpinion: { reviewer: { label: "Opus 5.6", runtime: "claude-code", modelKey: "opus" } },
  },
} as unknown as Partial<Task>;

describe("what an access profile means for Claude Code", () => {
  it("maps the choices of the access menu", () => {
    const mapped = BUILTIN_ACCESS_PROFILES.map(({ id }) => [
      id,
      resolveClaudeCodeAccess(permissionsFor(id), policy),
    ]);
    expect(mapped).toEqual([
      ["ask_for_approval", "ask"],
      ["approve_for_me", "auto"],
      ["full_access", "full"],
    ]);
  });

  it.each([
    ["no profile", { accessSandboxMode: undefined }],
    ["read-only", { accessSandboxMode: "read-only" }],
    ["never asking inside the sandbox", { accessApprovalPolicy: "never" }],
    ["scoped", { accessProfileScoped: true }],
    ["an unavailable profile", { accessProfileUnavailable: true }],
    ["folder rules", { accessFilesystemRules: [{ path: "/x", access: "deny" }] }],
    ["site rules", { accessDomainRules: [{ pattern: "x.com", access: "deny" }] }],
    ["no commands", { shell: false }],
    ["no network", { accessNetworkMode: "disabled" }],
  ])("refuses %s, whose limits it can't keep to", (_name, more) => {
    const permissions = { ...permissionsFor("ask_for_approval"), ...more } as WorkspacePermissions;
    expect(() => resolveClaudeCodeAccess(permissions, policy)).toThrow("access profile's limits");
  });

  it("refuses every profile when an administrator requires the sandbox or limits the network", () => {
    const network = { ...policy.network, blockedDomains: ["x.com"] };
    for (const { id } of BUILTIN_ACCESS_PROFILES) {
      const permissions = permissionsFor(id);
      for (const more of [{ requireSandboxForShell: true }, { network }]) {
        expect(() => resolveClaudeCodeAccess(permissions, { ...policy, ...more })).toThrow();
      }
    }
  });
});

describe("the access of a second opinion", () => {
  const permissionsOfReview = (accessProfileId?: string) => {
    const workspace = { id: "w", name: "w", path: "/w", createdAt: 0, permissions: open } as Any;
    const task = { id: "r", ...REVIEW, agentConfig: { ...REVIEW.agentConfig, accessProfileId } };
    const profile = resolveEffectiveAccessProfile({ task: task as Any, workspace });
    return applyAccessProfileToWorkspace(workspace, profile).permissions;
  };
  const resolve = (permissions: WorkspacePermissions, more = {}) =>
    resolveClaudeCodeTaskAccess(REVIEW as Task, permissions, { ...policy, ...more });

  it.each([undefined, ...BUILTIN_ACCESS_PROFILES.map(({ id }) => id)])(
    "may read, and nothing more, whatever the session has: %s",
    (id) => {
      const permissions = permissionsOfReview(id);
      expect(permissions).toMatchObject({ write: false, shell: false, network: false });
      expect(resolve(permissions)).toBe("ask");
      const ordinary = { id: "t", agentConfig: {} } as Task;
      expect(() => resolveClaudeCodeTaskAccess(ordinary, permissions, policy)).toThrow();
    },
  );

  it("is refused where reading itself is limited", () => {
    const permissions = permissionsOfReview();
    for (const more of [
      { read: false },
      { accessProfileScoped: true },
      { accessProfileUnavailable: true },
      { accessFilesystemRules: [{ path: "/x", access: "deny" }] },
    ]) {
      expect(() => resolve({ ...permissions, ...more } as WorkspacePermissions)).toThrow(
        "Ask another model",
      );
    }
    expect(() => resolve(permissions, { requireSandboxForShell: true })).toThrow();
  });
});
