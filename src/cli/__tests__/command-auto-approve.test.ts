import { afterEach, describe, expect, it, vi } from "vitest";
import { BuiltinToolsSettingsManager } from "../../electron/agent/tools/builtin-settings";
import {
  PermissionEngine,
  type PermissionEngineRequest,
} from "../../electron/agent/runtime/PermissionEngine";
import { withSafeCommandAutoApprove } from "../../shared/command-auto-approve";
import { buildAutoApproveRules } from "../../electron/agent/tools/auto-approve-rules";
import { ruleCouldAllowTool } from "../../electron/agent/tools/unreachable-tools";
import { describeCommandAutoApprove, setCommandAutoApprove } from "../command-auto-approve";

function memorySettings() {
  let settings = BuiltinToolsSettingsManager.getDefaultSettings();
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => settings);
  vi.spyOn(BuiltinToolsSettingsManager, "saveSettings").mockImplementation((next) => {
    settings = next;
  });
  return () => settings;
}

const savedRules = () =>
  buildAutoApproveRules((key) => BuiltinToolsSettingsManager.getToolAutoApprove(key));

/** What Full access decides, with the rules the daemon builds from the settings. */
function decide(command: string): string {
  return evaluateInFullAccess({ toolName: "run_command", toolInput: { command }, command });
}

function decideExport(toolName: string, toolInput: Record<string, unknown>): string {
  return evaluateInFullAccess({ toolName, toolInput, approvalType: "data_export" });
}

function evaluateInFullAccess(
  call: Pick<PermissionEngineRequest, "toolName" | "toolInput" | "command" | "approvalType">,
): string {
  return PermissionEngine.evaluate({
    ...call,
    mode: "bypass_permissions",
    workspace: {
      path: "/workspace",
      permissions: {
        read: true,
        write: true,
        delete: true,
        network: true,
        shell: true,
        accessProfileId: "full_access",
        accessSandboxMode: "danger-full-access",
        accessApprovalPolicy: "never",
        accessReviewer: "none",
        accessNetworkMode: "enabled",
      },
    },
    rules: savedRules(),
  }).decision;
}

afterEach(() => vi.restoreAllMocks());

describe("cowork tools auto-approve", () => {
  it("lets rm run under Full access, and off refuses it again", () => {
    const current = memorySettings();
    expect(decide("rm -rf build && make")).toBe("deny");

    expect(setCommandAutoApprove("run_command", "on")).toEqual({
      tool: "run_command",
      enabled: true,
    });
    expect(decide("rm -rf build && make")).toBe("allow");

    setCommandAutoApprove("run_command", "off");
    expect(decide("rm -rf build && make")).toBe("deny");
    // The security audit warns while any override is left.
    expect(current().toolAutoApprove).toEqual({});
  });

  it("grants rm from the CLI only, and the desktop switch withdraws it", () => {
    const current = memorySettings();
    const desktopSwitch = (enabled: boolean) =>
      BuiltinToolsSettingsManager.saveSettings({
        ...current(),
        toolAutoApprove: withSafeCommandAutoApprove(current().toolAutoApprove, enabled),
      });

    desktopSwitch(true);
    expect(BuiltinToolsSettingsManager.getToolAutoApprove("run_command")).toBe(true);
    expect(BuiltinToolsSettingsManager.getRmAutoApprove()).toBe(false);

    setCommandAutoApprove("run_command", "on");
    expect(BuiltinToolsSettingsManager.getRmAutoApprove()).toBe(true);

    desktopSwitch(false);
    expect(current().toolAutoApprove).toEqual({});
    // Switching it on again in the app does not bring the rm permission back.
    desktopSwitch(true);
    expect(BuiltinToolsSettingsManager.getRmAutoApprove()).toBe(false);
  });

  it.each(["git reset --hard HEAD~1", "git push --force", "npm publish", "sudo rm -rf build"])(
    "still refuses %s",
    (command) => {
      memorySettings();
      setCommandAutoApprove("run_command", "on");
      expect(decide(command)).toBe("deny");
    },
  );

  it.each([
    ["analyze_image", "code.png"],
    ["read_pdf_visual", "scan.pdf"],
  ])("lets %s run without asking, and off withdraws it", (toolName, file) => {
    const current = memorySettings();
    expect(decideExport(toolName, { path: file })).toBe("ask");

    setCommandAutoApprove("analyze_image", "on");
    expect(decideExport(toolName, { path: file })).toBe("allow");
    // An unattended run is offered the tool only when a rule could allow it.
    expect(savedRules().some((rule) => ruleCouldAllowTool(rule, toolName))).toBe(true);

    setCommandAutoApprove("analyze_image", "off");
    expect(decideExport(toolName, { path: file })).toBe("ask");
    expect(current().toolAutoApprove).toEqual({});
  });

  it.each(["run_command", "analyze_image"])(
    "names the data folder it changed for %s and promises nothing about the desktop app",
    (tool) => {
      for (const enabled of [true, false]) {
        const text = describeCommandAutoApprove(tool, enabled, "/home/me/.cowork");
        expect(text).toContain("the data folder /home/me/.cowork.");
        expect(text).not.toMatch(/desktop app|every run/);
      }
    },
  );

  it("covers no other export, and each tool keeps its own switch", () => {
    memorySettings();
    setCommandAutoApprove("analyze_image", "on");
    expect(
      decideExport("http_request", { url: "https://example.com", method: "POST", body: "x" }),
    ).not.toBe("allow");
    expect(decide("rm -rf build")).toBe("deny");

    setCommandAutoApprove("run_command", "on");
    setCommandAutoApprove("run_command", "off");
    expect(decideExport("analyze_image", { path: "code.png" })).toBe("allow");

    setCommandAutoApprove("analyze_image", "off");
    setCommandAutoApprove("run_command", "on");
    expect(decideExport("analyze_image", { path: "code.png" })).toBe("ask");
  });

  it.each([
    ["browser_click", "on"],
    ["read_pdf_visual", "on"],
    ["analyze_image", "yes"],
    ["run_command", "yes"],
    [undefined, "on"],
    ["run_command", undefined],
  ])("rejects %s %s without saving", (tool, state) => {
    memorySettings();
    expect(() => setCommandAutoApprove(tool, state)).toThrow("Usage: cowork tools auto-approve");
    expect(BuiltinToolsSettingsManager.saveSettings).not.toHaveBeenCalled();
  });
});
