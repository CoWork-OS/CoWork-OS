import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeMontyPool, runMontyCode } from "../src/electron/sandbox/monty-engine";
import { buildDefaultGameBriefMarkdown, GAME_BRIEF_FIELDS } from "../src/shared/game-brief";
import { classifyGameTaskText } from "../src/shared/game-task-signals";

const skillsDir = resolve("resources/skills");
const skillDir = join(skillsDir, "game-md");
const manifest = JSON.parse(readFileSync(join(skillsDir, "game-md.json"), "utf8"));

function listFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? listFiles(full) : [full];
  });
}

describe("game-md bundled skill", () => {
  afterAll(async () => {
    await closeMontyPool();
  });

  it("is a medium-budget Engineering skill with no binaries or scripts", () => {
    expect(manifest.id).toBe("game-md");
    expect(manifest.name).toBe("Playable Game Loop");
    expect(manifest.category).toBe("Engineering");
    expect(manifest.metadata.author).toBe("CoWork OS Contributors");
    expect(manifest.metadata.authoring.complexity).toBe("medium");
    expect(manifest.requires).toBeUndefined();
    expect(manifest.metadata.homepage).toBeUndefined();
    expect(manifest.prompt.length).toBeLessThanOrEqual(5000);
    expect(readdirSync(skillDir)).not.toContain("scripts");
  });

  it("names every brief field inline and says paid calls ask", () => {
    for (const field of GAME_BRIEF_FIELDS) {
      expect(manifest.prompt, field.label).toContain(field.label);
    }
    expect(manifest.prompt).toContain("asks");
    expect(manifest.prompt).toContain("Core loop");
    expect(manifest.prompt).toContain("never approves");
  });

  it("ships the brief template exactly as CoWork creates it", () => {
    const template = readFileSync(join(skillDir, "references", "brief-template.md"), "utf8");
    expect(template).toBe(buildDefaultGameBriefMarkdown());
  });

  it("keeps routing examples in line with the game task signal", () => {
    const { positive, negative } = manifest.metadata.routing.examples;
    for (const text of positive) expect(classifyGameTaskText(text).signal, text).toBe("strong");
    for (const text of negative) expect(classifyGameTaskText(text).signal, text).not.toBe("strong");
  });

  it("keeps routing keywords phrase-only for the generic words", () => {
    const keywords: string[] = manifest.metadata.routing.keywords;
    expect(keywords).not.toContain("game");
    expect(keywords).not.toContain("prototype");
  });

  it("mentions no outside services or setup commands", () => {
    const files = [join(skillsDir, "game-md.json"), ...listFiles(skillDir)];
    for (const file of files) {
      const text = readFileSync(file, "utf8").toLowerCase();
      for (const forbidden of ["astra", "codex mcp", "mcp-relay", "fal.ai"]) {
        expect(text.includes(forbidden), `${file} mentions ${forbidden}`).toBe(false);
      }
    }
  });

  it("runs the door exercise geometry check in Monty", async () => {
    const doc = readFileSync(join(skillDir, "references", "door-exercise.md"), "utf8");
    const match = /```python\n([\s\S]*?)```/.exec(doc);
    expect(match).not.toBeNull();
    const code = match![1];
    expect(code).not.toMatch(/^\s*(import|from)\s/m);
    const result = await runMontyCode({ code });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const output = result.output as { ok: boolean; checks: { name: string; passed: boolean }[] };
    expect(output.ok).toBe(true);
    expect(output.checks.length).toBeGreaterThanOrEqual(8);
    expect(output.checks.every((check) => check.passed)).toBe(true);
  });
});
