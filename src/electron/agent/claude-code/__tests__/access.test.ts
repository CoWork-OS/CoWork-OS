import { describe, expect, it } from "vitest";
import { BUILTIN_ACCESS_PROFILES } from "../../../../shared/access-profiles";
import type { WorkspacePermissions } from "../../../../shared/types";
import type { AdminPolicies } from "../../../admin/policies";
import {
  applyAccessProfileToWorkspace,
  resolveEffectiveAccessProfile,
} from "../../../security/access-profile-resolver";
import { resolveClaudeCodeAccess } from "../access";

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
