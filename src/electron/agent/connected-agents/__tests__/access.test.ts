import { describe, expect, it } from "vitest";
import { BUILTIN_ACCESS_PROFILES } from "../../../../shared/access-profiles";
import {
  CONNECTED_AGENT_PROGRAMS,
  connectedAgentAccessFor,
} from "../../../../shared/connected-agents";
import type { WorkspacePermissions } from "../../../../shared/types";
import type { AdminPolicies } from "../../../admin/policies";
import { resolveConnectedAgentAccess } from "../access";

const all = { read: true, write: true, delete: true, shell: true, network: true };
const FULL = {
  ...all,
  accessSandboxMode: "danger-full-access",
  accessApprovalPolicy: "never",
  accessReviewer: "none",
  accessNetworkMode: "enabled",
} as WorkspacePermissions;
const ASK = {
  ...all,
  accessSandboxMode: "workspace-write",
  accessApprovalPolicy: "on-request",
  accessReviewer: "user",
  accessNetworkMode: "on-request",
} as WorkspacePermissions;
const runtime = {
  requireSandboxForShell: false,
  network: { defaultAction: "allow", allowedDomains: [], blockedDomains: [] },
} as unknown as AdminPolicies["runtime"];

describe("the access of an added agent", () => {
  const resolve = (
    program: Parameters<typeof resolveConnectedAgentAccess>[0]["program"],
    permissions: WorkspacePermissions,
    policy = runtime,
  ) => resolveConnectedAgentAccess({ name: "Agent", program }, permissions, policy);

  it("takes every program with Full access, and only Codex and OpenCode with Ask for approval", () => {
    for (const program of [...CONNECTED_AGENT_PROGRAMS, "registry"] as const) {
      expect(resolve(program, FULL)).toBe("full");
      if (["codex", "opencode"].includes(program)) expect(resolve(program, ASK)).toBe("ask");
      else expect(() => resolve(program, ASK)).toThrow("only with Full access");
    }
  });

  it.each([
    ["a reviewer that isn't the person", { accessReviewer: "auto-review" }],
    ["reading only", { accessSandboxMode: "read-only" }],
    ["folder rules", { accessFilesystemRules: [{ path: "a", access: "deny" }] }],
    ["site rules", { accessDomainRules: [{ pattern: "a.com", access: "allow" }] }],
    ["no network", { accessNetworkMode: "disabled" }],
    ["no commands", { shell: false }],
    ["an unavailable profile", { accessProfileUnavailable: true }],
  ])("refuses Codex and OpenCode with %s", (_what, change) => {
    const permissions = { ...ASK, ...change } as WorkspacePermissions;
    for (const program of ["codex", "opencode"] as const) {
      expect(() => resolve(program, permissions)).toThrow("Ask for approval or Full access");
    }
  });

  it("refuses both where an administrator sets limits", () => {
    const strict = { ...runtime, requireSandboxForShell: true };
    for (const permissions of [ASK, FULL]) {
      expect(() => resolve("opencode", permissions, strict)).toThrow("outside CoWork OS's sandbox");
    }
  });

  it("says the same in the window", () => {
    const shown = (program: "opencode" | "copilot") =>
      BUILTIN_ACCESS_PROFILES.map((profile) => connectedAgentAccessFor(profile, program));
    expect(shown("opencode")).toEqual(["ask", null, "full"]);
    expect(shown("copilot")).toEqual([null, null, "full"]);
    const custom = { ...BUILTIN_ACCESS_PROFILES[0], shellAccess: false };
    expect(connectedAgentAccessFor(custom, "opencode")).toBeNull();
  });
});
