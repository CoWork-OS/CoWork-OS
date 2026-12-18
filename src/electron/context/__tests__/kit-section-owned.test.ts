import { describe, expect, it } from "vitest";
import {
  SECTION_OWNED_SPECIAL_HANDLING,
  WORKSPACE_HEALTH_FILES,
  WORKSPACE_KIT_CONTRACTS,
  WORKSPACE_OPTIONAL_KIT_FILES,
  WORKSPACE_PROMPT_ORDER,
  isSectionOwnedKitRelPath,
} from "../kit-contracts";

describe("isSectionOwnedKitRelPath", () => {
  it.each([
    "GAME.md",
    "./GAME.md",
    ".cowork/GAME.md",
    ".cowork\\GAME.md",
    "./.cowork/GAME.md",
    "game.md",
    ".COWORK/game.MD",
  ])("matches %j", (rel) => {
    expect(isSectionOwnedKitRelPath(rel)).toBe(true);
  });

  it.each([
    "projects/a/GAME.md",
    ".cowork/projects/a/GAME.md",
    "uploads/x/GAME.md",
    ".cowork/uploads/x/GAME.md",
    "memory/GAME-notes.md",
    "GAME-notes.md",
    "USER.md",
    "DESIGN.md",
    "",
    ".cowork/",
  ])("does not match %j", (rel) => {
    expect(isSectionOwnedKitRelPath(rel)).toBe(false);
  });
});

describe("GAME.md kit contract", () => {
  it("is an optional, game-scoped, section-owned kit file", () => {
    const contract = WORKSPACE_KIT_CONTRACTS["GAME.md"];
    expect(contract).toBeDefined();
    expect(contract.scope).toEqual(["game"]);
    expect(contract.parser).toBe("sectioned");
    expect(contract.freshnessDays).toBeUndefined();
    expect(contract.specialHandling).toBe("game-brief");
    expect(contract.mutability).toBe("user_owned");
    expect(contract.notHere).toEqual(["request_id", "status_url", "response_url"]);
    expect(WORKSPACE_OPTIONAL_KIT_FILES).toEqual(["GAME.md"]);
    expect(SECTION_OWNED_SPECIAL_HANDLING).toEqual(["game-brief"]);
  });

  it("stays out of the kit prompt slice and the health list", () => {
    expect(WORKSPACE_PROMPT_ORDER as readonly string[]).not.toContain("GAME.md");
    expect(WORKSPACE_HEALTH_FILES as readonly string[]).not.toContain("GAME.md");
  });
});
