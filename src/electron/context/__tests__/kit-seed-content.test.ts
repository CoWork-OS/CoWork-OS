import { describe, expect, it } from "vitest";
import { buildDefaultGameBriefMarkdown } from "../../../shared/game-brief";
import { buildDefaultDesignSystemMarkdown } from "../design-system-template";
import { WORKSPACE_KIT_CONTRACTS } from "../kit-contracts";
import { lintKitDoc } from "../kit-linter";
import { buildKitSeedContent, templatesForInit } from "../kit-operations";
import { parseKitDocumentFromString } from "../kit-parser";

const STAMP = "2026-12-18";

describe("buildKitSeedContent", () => {
  it("seeds DESIGN.md with the default design system, unchanged", () => {
    expect(buildKitSeedContent("DESIGN.md", ".cowork/DESIGN.md", STAMP)).toBe(
      buildDefaultDesignSystemMarkdown(),
    );
  });

  it("seeds USER.md with the same text as before", () => {
    expect(buildKitSeedContent("USER.md", ".cowork/USER.md", STAMP)).toBe(
      [
        "---",
        "file: USER.md",
        `updated: ${STAMP}`,
        `scope: ${WORKSPACE_KIT_CONTRACTS["USER.md"].scope.join(", ")}`,
        `mutability: ${WORKSPACE_KIT_CONTRACTS["USER.md"].mutability}`,
        "---",
        "# USER",
        "",
        "timezone: ",
        "communication_style: direct, concise",
        "default_language: English",
        "prefers: actionable outputs, ready-to-use snippets",
        "avoid: vague advice, unnecessary repetition",
        "",
      ].join("\n"),
    );
  });

  it("seeds other kit files with a bare heading", () => {
    expect(buildKitSeedContent("SOUL.md", ".cowork/SOUL.md", STAMP)).toBe(
      [
        "---",
        "file: SOUL.md",
        `updated: ${STAMP}`,
        `scope: ${WORKSPACE_KIT_CONTRACTS["SOUL.md"].scope.join(", ")}`,
        `mutability: ${WORKSPACE_KIT_CONTRACTS["SOUL.md"].mutability}`,
        "---",
        "# SOUL",
        "",
      ].join("\n"),
    );
  });

  it("seeds GAME.md with the brief template under game-scoped frontmatter", () => {
    const content = buildKitSeedContent("GAME.md", ".cowork/GAME.md", STAMP);
    const contract = WORKSPACE_KIT_CONTRACTS["GAME.md"];

    expect(content.startsWith("---\nfile: GAME.md\n")).toBe(true);
    expect(content).toContain("scope: game\n");
    expect(content).toContain(`updated: ${STAMP}\n`);
    expect(content).toContain(buildDefaultGameBriefMarkdown().trimEnd());

    const doc = parseKitDocumentFromString(content, contract, "GAME.md", ".cowork/GAME.md");
    expect(doc).not.toBeNull();
    expect(lintKitDoc(doc!, contract, new Date(`${STAMP}T00:00:00Z`))).toEqual([]);
  });

  it.each(["default", "venture_operator"] as const)(
    "never creates GAME.md during %s kit init",
    (preset) => {
      const relPaths = templatesForInit(new Date(), preset).map((template) => template.relPath);
      expect(relPaths.some((relPath) => /GAME\.md$/i.test(relPath))).toBe(false);
    },
  );
});
