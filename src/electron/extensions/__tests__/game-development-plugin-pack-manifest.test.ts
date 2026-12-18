import path from "node:path";
import { expect, it } from "vitest";
import { loadPlugin } from "../loader";

it("loads the Game Development pack with the playable-first brief guidance", async () => {
  const result = await loadPlugin(path.resolve("resources/plugin-packs/game-development"));
  expect(result.success).toBe(true);
  const manifest = result.plugin!.manifest;
  expect(manifest.type).toBe("pack");
  expect(manifest.description).toContain(".cowork/GAME.md");
  expect(manifest.keywords).toEqual(
    expect.arrayContaining(["playtest", "game-brief", "prototype", "game-feel"]),
  );
  expect("slashCommands" in manifest).toBe(false);

  const gamedevSkills = (manifest.skills ?? []).filter((skill) => skill.id.startsWith("gamedev-"));
  expect(gamedevSkills).toHaveLength(4);
  for (const skill of gamedevSkills) {
    expect(skill.prompt, skill.id).toContain(".cowork/GAME.md");
  }

  const tryAsking = manifest.tryAsking ?? [];
  for (const prompt of tryAsking.slice(0, 3)) {
    expect(prompt).not.toMatch(/meshy|credit/i);
  }
  const meshy = tryAsking.find((prompt) => /meshy/i.test(prompt));
  expect(meshy).toContain("tell me the credit cost and wait for my yes");
});
