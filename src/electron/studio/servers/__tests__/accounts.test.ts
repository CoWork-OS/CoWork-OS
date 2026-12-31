import { describe, expect, it } from "vitest";
import type { StoredAccount } from "../../contracts";
import { accountFromInput, normalizeConfigDir, signInCommand } from "../accounts";

const machine = { id: "m1", name: "Lambda 1", host: "203.0.113.5", user: "ubuntu", port: 2222 };
const find = (id: string) => (id === "m1" ? machine : undefined);
const stored: StoredAccount = {
  id: "a1",
  machineId: "m1",
  program: "claude",
  label: "Work",
  configDir: "",
  status: { signedIn: true },
};
const input = { machineId: "m1", program: "claude" as const, label: "Second", configDir: "" };

describe("sign-ins on servers", () => {
  it("live in a folder of their own below the home folder", () => {
    expect(normalizeConfigDir(" ~/.claude-work/ ")).toBe(".claude-work");
    for (const bad of ["/etc", "../x", "a/../b", "~/a b", "$(id)", ".ssh", "~/.config", "-x"]) {
      expect(() => normalizeConfigDir(bad)).toThrow();
    }
  });

  it("are not entered twice, and lose their state when they move", () => {
    expect(() => accountFromInput(input, [stored], find)).toThrow('"Work" already uses');
    expect(accountFromInput({ ...input, configDir: "~/.claude-2" }, [stored], find).status).toEqual(
      {},
    );
    expect(accountFromInput({ ...input, id: "a1", label: "New name" }, [stored], find)).toEqual({
      ...stored,
      label: "New name",
    });
    expect(
      accountFromInput({ ...input, id: "a1", configDir: ".other" }, [stored], find).status,
    ).toEqual({});
    expect(() => accountFromInput({ ...input, machineId: "m9" }, [], find)).toThrow("machine");
  });

  it("are made by the person with the program's own command", () => {
    const command = signInCommand({ ...stored, configDir: ".claude-2" }, machine);
    expect(command).toMatch(/^ssh -t -p 2222 -l ubuntu 203\.0\.113\.5 /);
    expect(command).toContain("claude auth login");
    expect(command).toContain('CLAUDE_CONFIG_DIR="$HOME/.claude-2"');
    expect(signInCommand({ ...stored, program: "codex" }, machine)).toContain(
      "codex login --device-auth",
    );
  });
});
