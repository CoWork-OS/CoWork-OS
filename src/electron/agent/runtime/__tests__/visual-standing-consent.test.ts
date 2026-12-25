import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type {
  PermissionPromptActionOption,
  PermissionRule,
  Workspace,
  WorkspacePermissions,
} from "../../../../shared/types";
import { PermissionEngine, type PermissionEngineRequest } from "../PermissionEngine";
import { visualConsentScopes } from "../visual-standing-consent";

let root: string;
let workspace: Workspace;

const basePermissions: WorkspacePermissions = {
  read: true,
  write: true,
  delete: true,
  shell: true,
  network: true,
};
const fullAccess: WorkspacePermissions = {
  ...basePermissions,
  accessProfileId: "full_access",
  accessSandboxMode: "danger-full-access",
  accessApprovalPolicy: "never",
  accessReviewer: "none",
  accessNetworkMode: "enabled",
  unrestrictedFileAccess: true,
};

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cowork-visual-consent-")));
  for (const dir of ["home/shots", "outside"])
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  for (const file of ["home/a.png", "home/shots/b.png", "home/scan.pdf", "outside/x.png"])
    fs.writeFileSync(path.join(root, file), file);
  fs.symlinkSync(path.join(root, "outside/x.png"), path.join(root, "home/link.png"));
  fs.symlinkSync(path.join(root, "home/a.png"), path.join(root, "home/alias.png"));
  workspace = {
    id: "home",
    name: "Home",
    path: path.join(root, "home"),
    createdAt: 0,
    permissions: basePermissions,
  };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const saved = (source: PermissionRule["source"] = "workspace_db"): PermissionRule[] =>
  visualConsentScopes().map((scope) => ({ source, effect: "allow", scope }));

function evaluate(
  file: string | undefined,
  rules: PermissionRule[],
  overrides: Partial<PermissionEngineRequest> = {},
) {
  return PermissionEngine.evaluate({
    workspace,
    mode: "default",
    toolName: "analyze_image",
    toolInput: file === undefined ? {} : { path: file },
    approvalType: "data_export",
    rules,
    ...overrides,
  });
}
const decide = (...args: Parameters<typeof evaluate>) => evaluate(...args).decision;
const alwaysAllow = (options: PermissionPromptActionOption[]) =>
  options.find((option) => option.action === "allow_workspace");

describe("what Always allow offers on a picture or PDF", () => {
  it.each(["analyze_image", "read_pdf_visual"])(
    "names both tools for the workspace when %s asks, and keeps the request's own scope exact",
    (toolName) => {
      const { suggestions } = evaluate("a.png", [], { toolName });
      const option = alwaysAllow(suggestions);
      expect(option?.scopes).toEqual([
        { kind: "tool", toolName: "analyze_image", effectClass: "data_export" },
        { kind: "tool", toolName: "read_pdf_visual", effectClass: "data_export" },
      ]);
      expect(option?.coverage).toBe(
        "all pictures and PDF pages that tasks in Home look at. " +
          "Files outside the workspace can still ask first.",
      );
      // Once, session and every deny stay about the one file.
      for (const other of suggestions.filter((entry) => entry !== option)) {
        expect(other.scopes).toBeUndefined();
        expect(other.coverage).toBeUndefined();
      }
      expect(
        PermissionEngine.inferScope({
          workspace,
          mode: "default",
          toolName,
          toolInput: { path: "a.png" },
          approvalType: "data_export",
          rules: [],
        }),
      ).toMatchObject({ kind: "path", path: path.join(workspace.path, "a.png"), toolName });
    },
  );

  it("offers it for a file outside the workspace that file access asks about separately", () => {
    const option = alwaysAllow(evaluate(path.join(root, "outside/x.png"), []).suggestions);
    expect(option?.scopes).toHaveLength(2);
  });

  it("includes outside files under Full access, and says so", () => {
    workspace.permissions = fullAccess;
    for (const file of ["a.png", path.join(root, "outside/x.png")]) {
      const option = alwaysAllow(evaluate(file, []).suggestions);
      expect(option?.scopes).toHaveLength(2);
      expect(option?.coverage).toBe(
        "all pictures and PDF pages that tasks in Home look at, also outside the workspace.",
      );
    }
  });

  it("stays on the one file where nobody chose to open files outside the workspace", () => {
    workspace.isTemp = true;
    const option = alwaysAllow(evaluate(path.join(root, "outside/x.png"), []).suggestions);
    expect(option?.scopes).toBeUndefined();
    expect(option?.coverage).toBe("only this file, because it is outside this workspace.");
  });

  it("leaves other requests alone", () => {
    for (const overrides of [
      { toolName: "http_request", toolInput: { url: "https://example.com", method: "POST" } },
      { toolName: "analyze_image", approvalType: "external_file_access" as const },
      { toolName: "read_terminal" },
      { toolName: "spawn_agent" },
    ]) {
      const { suggestions } = evaluate("a.png", [], overrides);
      expect(suggestions.some((option) => option.scopes || option.coverage)).toBe(false);
    }
  });

  it("keeps a long workspace name short and says 'this workspace' for a temporary one", () => {
    workspace.name = "n".repeat(200);
    expect(alwaysAllow(evaluate("a.png", []).suggestions)?.coverage?.length).toBeLessThan(180);
    workspace.isTemp = true;
    expect(alwaysAllow(evaluate("a.png", []).suggestions)?.coverage).toContain(
      "tasks in this workspace look at",
    );
  });
});

describe("the saved consent", () => {
  // One set of rules covers "Always allow" and the switch in Settings.
  describe.each(["workspace_db", "legacy_builtin_settings"] as const)("from %s", (source) => {
    it.each([
      ["default", basePermissions],
      ["Full access", fullAccess],
    ])("covers every picture and PDF in the workspace (%s)", (_name, permissions) => {
      workspace.permissions = permissions;
      const rules = saved(source);
      expect(decide("a.png", [])).toBe("ask");
      for (const file of ["a.png", "shots/b.png", path.join(workspace.path, "alias.png")])
        expect(decide(file, rules)).toBe("allow");
      expect(decide("scan.pdf", rules, { toolName: "read_pdf_visual" })).toBe("allow");
      // With no file named yet, a run nobody watches is offered the tool.
      expect(decide(undefined, rules)).toBe("allow");
    });

    it("answers for an outside file only the question about the model provider", () => {
      const rules = saved(source);
      const outside = path.join(root, "outside/x.png");
      for (const file of [outside, "link.png"]) {
        expect(decide(file, rules)).toBe("allow");
        // The tool asks this one itself before it opens the file.
        expect(decide(file, rules, { approvalType: "external_file_access" })).toBe("ask");
      }
    });

    it("covers outside files under Full access, unless a rule says otherwise", () => {
      workspace.permissions = fullAccess;
      const rules = saved(source);
      const outside = path.join(root, "outside/x.png");
      for (const file of [outside, "link.png", "../outside/x.png"]) {
        expect(decide(file, [])).toBe("ask");
        expect(decide(file, rules)).toBe("allow");
        const deny: PermissionRule = {
          source: "workspace_db",
          effect: "deny",
          scope: { kind: "path", path: path.join(root, "outside") },
        };
        expect(decide(file, [...rules, deny])).not.toBe("allow");
      }
    });

    it("does not cover an outside file an old temporary workspace would open unasked", () => {
      workspace.isTemp = true;
      const rules = saved(source);
      for (const file of [path.join(root, "outside/x.png"), "link.png", "../outside/x.png"])
        expect(decide(file, rules)).toBe("ask");
    });

    it("covers a folder the person added to the workspace", () => {
      workspace.permissions = { ...basePermissions, allowedPaths: [path.join(root, "outside")] };
      expect(decide(path.join(root, "outside/x.png"), saved(source))).toBe("allow");
    });

    it.each(["session", "workspace_db", "workspace_manifest", "profile"] as const)(
      "loses to a deny from %s, for the tool, the file or its folder",
      (denySource) => {
        const file = path.join(workspace.path, "a.png");
        const denies: PermissionRule["scope"][] = [
          { kind: "tool", toolName: "analyze_image" },
          { kind: "path", path: file },
          { kind: "path", path: file, toolName: "analyze_image" },
          { kind: "path", path: workspace.path },
        ];
        for (const scope of denies) {
          const deny: PermissionRule = { source: denySource, effect: "deny", scope };
          expect(decide("a.png", [...saved(source), deny])).not.toBe("allow");
          // The same picture under another name.
          expect(decide("alias.png", [...saved(source), deny])).not.toBe("allow");
        }
      },
    );

    it("asks again for a file whose own rule says to ask", () => {
      const ask: PermissionRule = {
        source: "session",
        effect: "ask",
        scope: { kind: "path", path: path.join(workspace.path, "a.png") },
      };
      expect(decide("a.png", [...saved(source), ask])).toBe("ask");
      expect(decide("shots/b.png", [...saved(source), ask])).toBe("allow");
    });

    it("does not lift Plan mode or a limit of the access profile", () => {
      const rules = saved(source);
      const refused = (permissions: Partial<WorkspacePermissions>, overrides = {}) => {
        workspace.permissions = { ...basePermissions, ...permissions };
        expect(decide("a.png", [], overrides), JSON.stringify(permissions)).toBe("deny");
        expect(decide("a.png", rules, overrides), JSON.stringify(permissions)).toBe("deny");
      };
      refused({}, { mode: "plan" });
      refused({ accessProfileUnavailable: true });
      refused({ ...fullAccess, accessNetworkMode: "disabled" });
      refused({
        ...fullAccess,
        accessFilesystemScoped: true,
        accessFilesystemRules: [{ path: workspace.path, access: "deny" }],
      });
    });

    it("sticks under a named read-only profile, which asks instead of refusing", () => {
      workspace.permissions = {
        ...basePermissions,
        write: false,
        accessProfileId: "read_only",
        accessSandboxMode: "read-only",
        accessApprovalPolicy: "on-request",
        accessReviewer: "user",
        accessNetworkMode: "enabled",
      };
      expect(decide("a.png", [], { mode: "plan" })).toBe("ask");
      expect(decide("a.png", saved(source), { mode: "plan" })).toBe("allow");
    });

    it("covers no other tool", () => {
      const rules = saved(source);
      const others: Array<Partial<PermissionEngineRequest>> = [
        {
          toolName: "http_request",
          toolInput: { url: "https://example.com", method: "POST", body: "x" },
        },
        { toolName: "read_terminal", toolInput: {} },
        { toolName: "gpu_run", toolInput: { command: "python train.py" } },
      ];
      for (const overrides of others) {
        const withRules = evaluate("a.png", rules, overrides);
        expect(withRules.decision).toBe(evaluate("a.png", [], overrides).decision);
        expect(withRules.matchedRule).toBeUndefined();
      }
    });
  });

  it("keeps a one-file rule from an earlier version working", () => {
    const rule: PermissionRule = {
      source: "workspace_db",
      effect: "allow",
      scope: {
        kind: "path",
        path: path.join(workspace.path, "a.png"),
        toolName: "analyze_image",
        effectClass: "data_export",
      },
    };
    expect(decide("a.png", [rule])).toBe("allow");
    expect(decide("shots/b.png", [rule])).toBe("ask");
  });
});
