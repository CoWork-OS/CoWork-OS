import { access } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "vitest";
import { isValidSlashCommandName } from "../../../shared/message-shortcuts";
import { loadPlugin } from "../loader";

it("loads Proof Lab as a feature pack and maps /proof to its packaged workflow and runner", async () => {
  const packPath = path.resolve("resources/plugin-packs/proof-lab");
  const result = await loadPlugin(packPath);
  expect(result.success).toBe(true);
  const manifest = result.plugin?.manifest;
  expect(manifest?.type).toBe("pack");

  const commands = { proof: "investigate", "proof-status": "status", "proof-export": "export" };
  for (const [commandName, action] of Object.entries(commands)) {
    const skillId = `proof-lab:${action}`;
    const command = manifest?.slashCommands?.find(({ name }) => name === commandName);
    expect(command?.skillId).toBe(skillId);
    expect(isValidSlashCommandName(skillId)).toBe(true);
    const skill = manifest?.skillDirectories?.find(({ id }) => id === skillId);
    expect(skill).toBeDefined();
    await access(path.join(packPath, skill!.path, "SKILL.md"));
  }
  for (const script of ["proof.mjs", "campaign.mjs", "lean-tools.mjs"]) {
    await access(path.join(packPath, "skills", "proof-lab", "scripts", script));
  }
});
