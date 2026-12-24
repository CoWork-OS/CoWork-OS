import { afterEach, describe, expect, it, vi } from "vitest";
import { BuiltinToolsSettingsManager } from "../../electron/agent/tools/builtin-settings";
import { PermissionEngine } from "../../electron/agent/runtime/PermissionEngine";
import { withSafeCommandAutoApprove } from "../../shared/command-auto-approve";
import { setCommandAutoApprove } from "../command-auto-approve";

function memorySettings() {
  let settings = BuiltinToolsSettingsManager.getDefaultSettings();
  vi.spyOn(BuiltinToolsSettingsManager, "loadSettings").mockImplementation(() => settings);
  vi.spyOn(BuiltinToolsSettingsManager, "saveSettings").mockImplementation((next) => {
    settings = next;
  });
  return () => settings;
}

/** What Full access decides, with the rule the daemon builds from the setting. */
function decide(command: string): string {
  const autoApprove = BuiltinToolsSettingsManager.getToolAutoApprove("run_command");
  return PermissionEngine.evaluate({
    toolName: "run_command",
    toolInput: { command },
    command,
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
    rules: autoApprove
      ? [
          {
            source: "legacy_builtin_settings",
            effect: "allow",
            scope: { kind: "tool", toolName: "run_command" },
          },
        ]
      : [],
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
    ["browser_click", "on"],
    ["run_command", "yes"],
    [undefined, "on"],
    ["run_command", undefined],
  ])("rejects %s %s without saving", (tool, state) => {
    memorySettings();
    expect(() => setCommandAutoApprove(tool, state)).toThrow("Usage: cowork tools auto-approve");
    expect(BuiltinToolsSettingsManager.saveSettings).not.toHaveBeenCalled();
  });
});
